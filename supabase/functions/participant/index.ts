// Signed-in participants (learn.html). A student may correct their own GitHub username (team repositories
// and certificates use it), correct the college they typed under "Other", and withdraw from a cohort, the last
// two before their team is published.
//
// Once their team is published, they also get their team ready for week 1 and check in every week:
//   team            the team, its members, its setup checks and its weekly check-ins
//   submit_repo     leader: the team's GitHub repository link (then checked)
//   check_repo      anyone in the team: check the collaborators again
//   submit_key      leader: the team's OpenAI API key (checked, then stored encrypted)
//   check_key       anyone in the team: check the saved key again (is there still credit?)
//   upload_checkin  anyone in the team: a screenshot of this week's Google Meet discussion
//   feedback        anyone in the team: the weekly feedback staff have released, the team's contribution
//                   record, and what the team's and their own score are made of. Teammates' AI ratings are
//                   not shown, and no team ever sees another team's score or its rank.
import { audit, db, getCohort, getSettings, multiline, safeText, serve, str, UserError } from "../_shared/common.ts";
import { checkRepo, recheckKey, submitKey } from "../_shared/checks.ts";
import { notifyCheckin, notifyWithdrawn } from "../_shared/notify.ts";
import { checkinPath, checkinWeeks, MAX_IMAGE_BYTES, parseRepo, sniffImage, teamReady, waitBeforeCheck } from "../_shared/setup.ts";
import { collegeKey } from "../_shared/text.ts";
import { OTHER_COLLEGE, participantChange, typedCollege } from "../_shared/validate.ts";

const TEAM_ACTIONS = ["team", "feedback", "submit_repo", "check_repo", "submit_key", "check_key", "upload_checkin"];
const TEAM_COLS = "id, cohort_id, college_id, name, status, leader_id, repo_url, repo_status, repo_missing, repo_checked_at, key_last4, key_status, key_checked_at, key_sent_at";
const BUCKET = "team-checkins";

async function signedInEmail(req: Request): Promise<string> {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = await db.auth.getUser(jwt);
  const email = data.user?.email?.toLowerCase();
  if (!email) throw new UserError("Please sign in again.");
  return email;
}

function decodeImage(b64: unknown): Uint8Array {
  const s = typeof b64 === "string" ? b64.replace(/^data:[^,]*,/, "") : "";
  if (!s) throw new UserError("Choose the screenshot to upload.");
  if (s.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 8) throw new UserError("That image is too big. Use a screenshot under 1 MB.");
  try {
    return Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
  } catch {
    throw new UserError("That file could not be read. Try another screenshot.");
  }
}

serve(async (req, b) => {
  const email = await signedInEmail(req);
  const cohortId = str(b.cohort_id, 40);
  const { data: st } = await db.from("students").select("id, name, email, reference, cohort_id, college_id, college_other, status, team_id, github")
    .eq("email", email).eq("cohort_id", cohortId).maybeSingle();
  if (!st || st.status === "withdrawn") throw new UserError("You are not registered for this cohort.");

  // ------------------------------------------------ the team: setup before week 1, weekly check-ins
  if (TEAM_ACTIONS.includes(b.action)) {
    const { data: team } = st.team_id ? await db.from("teams").select(TEAM_COLS).eq("id", st.team_id).maybeSingle() : { data: null };
    if (!team || team.status !== "published") throw new UserError("Your team has not been announced yet.");
    const isLeader = team.leader_id === st.id;
    const leaderOnly = () => { if (!isLeader) throw new UserError("Only your team leader can do this."); };

    if (b.action === "team") {
      const [{ data: members }, { data: checkins }, c, s] = await Promise.all([
        db.from("students").select("id, name, github, team_role").eq("team_id", team.id).neq("status", "withdrawn").order("created_at"),
        db.from("team_checkins").select("week, image_path, note, uploaded_by, updated_at").eq("team_id", team.id).order("week"),
        getCohort(cohortId),
        getSettings(),
      ]);
      const urls = checkins?.length
        ? (await db.storage.from(BUCKET).createSignedUrls(checkins.map((x) => x.image_path), 3600)).data ?? [] : [];
      const names = new Map((members ?? []).map((m) => [m.id, m.name]));
      return {
        team: { ...team, ready: teamReady(team) },
        me: st.id,
        is_leader: isLeader,
        members: members ?? [],
        checker: s.github_checker ?? null,
        weeks: checkinWeeks(c),
        checkins: (checkins ?? []).map((x, i) => ({
          week: x.week, note: x.note, updated_at: x.updated_at, by: names.get(x.uploaded_by) ?? null, url: urls[i]?.signedUrl ?? null,
        })),
      };
    }

    if (b.action === "feedback") {
      const [weeks, members, mws, judging, mine, checkins, s, held] = await Promise.all([
        db.from("team_weeks").select("week, pass, delivery, deliverables, prs, judging, feedback, delivery_note, scored_at, released_at")
          .eq("team_id", team.id).not("released_at", "is", null).order("week"),
        db.from("students").select("id, name, github, team_role").eq("team_id", team.id).neq("status", "withdrawn").order("created_at"),
        db.from("member_weeks").select("*").eq("team_id", team.id).order("week"),
        db.from("team_judging").select("panel, ai_marks, override_score, selected").eq("team_id", team.id).maybeSingle(),
        db.from("member_judging").select("override_score, distinction").eq("student_id", st.id).maybeSingle(),
        db.from("team_checkins").select("week").eq("team_id", team.id),
        getSettings(),
        db.from("sessions").select("id").eq("cohort_id", team.cohort_id).eq("kind", "live").eq("published", true).lt("starts_at", new Date().toISOString()),
      ]);
      for (const r of [weeks, members, mws, judging, mine, checkins, held]) if (r.error) throw r.error;
      const released = new Set((weeks.data ?? []).map((w) => w.week));
      const ids = (members.data ?? []).map((m) => m.id);
      const heldIds = (held.data ?? []).map((x) => x.id);
      const { data: att } = heldIds.length && ids.length
        ? await db.from("attendance").select("student_id, session_id").in("student_id", ids).in("session_id", heldIds) : { data: [] };
      const rate = (id: string) => heldIds.length ? (att ?? []).filter((a) => a.student_id === id).length / heldIds.length : null;
      // Results are out once the teams are selected (by the scoring job or staff): from then on the team sees its
      // final judging marks too.
      const { count } = await db.from("team_judging").select("team_id", { count: "exact", head: true }).eq("cohort_id", team.cohort_id).eq("selected", true);
      const out = (count ?? 0) > 0;
      return {
        me: st.id,
        scoring: s.scoring ?? {},
        weeks: weeks.data ?? [],
        members: members.data ?? [],
        // Everyone sees who met the weekly rule; only you see your own AI ratings.
        member_weeks: (mws.data ?? []).filter((m) => released.has(m.week)).map((m) => m.student_id === st.id ? m : {
          student_id: m.student_id, week: m.week, rule_met: m.rule_met, merged_prs: m.merged_prs, reviews: m.reviews, prs: m.prs,
        }),
        checkin_weeks: (checkins.data ?? []).map((x) => x.week),
        attendance: { team: ids.map(rate), mine: rate(st.id) },
        judging: out ? judging.data ?? null : null,
        my_judging: out ? mine.data ?? null : null,
        results_out: out,
      };
    }

    if (b.action === "submit_repo") {
      leaderOnly();
      const repo = parseRepo(b.repo);
      const wait = waitBeforeCheck(team.repo_checked_at);
      if (wait) throw new UserError(`Checked a moment ago. Try again in ${wait} seconds.`);
      if (repo.url !== team.repo_url) {
        const { error } = await db.from("teams").update({ repo_url: repo.url, repo_status: null, repo_missing: [], repo_checked_at: null }).eq("id", team.id);
        if (error) throw error;
        await audit(email, "repo_submitted", team.name, { repo: repo.url });
      }
      // A new link starts from nothing (so its findings are emailed), still throttled by the previous check.
      const fresh = repo.url === team.repo_url ? {} : { repo_url: repo.url, repo_status: null, repo_missing: [] };
      return await checkRepo({ ...team, ...fresh });
    }

    if (b.action === "check_repo") return await checkRepo(team);

    if (b.action === "submit_key") {
      leaderOnly();
      const r = await submitKey(team, str(b.key, 300), email, { emailed: true });
      await audit(email, r.stored ? "key_submitted" : "key_refused", team.name, { status: r.key_status, ...(r.stored ? { last4: r.last4 } : {}) });
      return r;
    }

    if (b.action === "check_key") return await recheckKey(team);

    // upload_checkin
    const week = Number(b.week);
    const { open } = checkinWeeks(await getCohort(cohortId));
    if (!open.includes(week)) throw new UserError(open.length ? `You can upload for week ${open.join(", ")} now.` : "Check-ins are not open for this cohort.");
    const bytes = decodeImage(b.image);
    if (bytes.length > MAX_IMAGE_BYTES) throw new UserError("That image is too big. Use a screenshot under 1 MB.");
    const kind = sniffImage(bytes);
    if (!kind) throw new UserError("Upload a PNG, JPEG or WebP screenshot.");
    const path = checkinPath(team.college_id, team.cohort_id, team.id, week, kind.ext);
    const { data: old } = await db.from("team_checkins").select("image_path").eq("team_id", team.id).eq("week", week).maybeSingle();
    const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: kind.type, upsert: true });
    if (up.error) throw up.error;
    if (old && old.image_path !== path) await db.storage.from(BUCKET).remove([old.image_path]);
    const note = safeText(multiline(b.note, 500)) || null;
    const { error } = await db.from("team_checkins").upsert({
      team_id: team.id, week, cohort_id: team.cohort_id, college_id: team.college_id, image_path: path, note, uploaded_by: st.id,
    });
    if (error) throw error;
    await audit(email, "checkin_uploaded", team.name, { week, replaced: Boolean(old) });
    if (!old) await notifyCheckin(team, week, st.name);
    return { week };
  }

  // ------------------------------------------------ own registration
  const change = participantChange(b);
  if (change.action === "update_github") {
    if (change.github === st.github) return { github: st.github };
    const { error } = await db.from("students").update({ github: change.github }).eq("id", st.id);
    if (error) throw error;
    await audit(email, "github_changed", st.reference, { from: st.github, to: change.github });
    return { github: change.github };
  }

  if (st.team_id) {
    const { data: t } = await db.from("teams").select("status").eq("id", st.team_id).single();
    if (t?.status === "published") throw new UserError("Your team has been published. Email us and we'll sort it out with your team.");
  }

  // A student under "Other" corrects their college: they choose it from the list, or type its name again.
  // A typed name that is on the list (however it is spelled) moves them to that college. Students can't add a
  // college to the list: RTIH does that in the admin.
  if (change.action === "update_college") {
    if (st.college_id !== OTHER_COLLEGE) throw new UserError("Your college is already on our list. If it is wrong, email us and we'll correct it.");
    const { data: cols, error: e1 } = await db.from("colleges").select("id, name").eq("active", true).neq("id", OTHER_COLLEGE);
    if (e1) throw e1;
    const typed = change.college_id === OTHER_COLLEGE ? typedCollege(change.college_other, st.name) : null;
    const listed = typed ? (cols ?? []).find((c) => collegeKey(c.name) === collegeKey(typed)) : (cols ?? []).find((c) => c.id === change.college_id);
    if (!typed && !listed) throw new UserError("Choose your college from the list.");
    const taken = (name: string) => new UserError(`Your student ID is already registered at ${name}. Email us and we'll sort it out.`);
    if (listed) {
      // the same move an admin makes under Colleges: it also takes the student out of a draft team under Other
      const { error } = await db.rpc("app_group_other", { p_students: [st.id], p_college: listed.id, p_name: null });
      if (error?.code === "P0001") throw /already registered/.test(error.message) ? taken(listed.name) : new UserError("We couldn't change your college. Email us and we'll correct it.");
      if (error) throw error;
      await audit(email, "college_changed_self", st.reference, { from: st.college_other, to: listed.id });
      return { college_id: listed.id, college_other: null, college: listed.name };
    }
    if (typed !== st.college_other) {
      const { error } = await db.from("students").update({ college_other: typed }).eq("id", st.id);
      if (error?.code === "23505") throw taken(typed!);
      if (error) throw error;
      await audit(email, "college_changed_self", st.reference, { from: st.college_other, to: typed });
    }
    return { college_id: OTHER_COLLEGE, college_other: typed, college: typed };
  }

  // withdraw
  await db.from("students").update({ status: "withdrawn", team_id: null, team_role: null }).eq("id", st.id);
  await audit(email, "withdrawn_self", st.reference, { reason: change.reason });
  await notifyWithdrawn(st);
  return { status: "withdrawn" };
});
