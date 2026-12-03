// Signed-in participants (learn.html). A student may correct their own GitHub username (team repositories
// and certificates use it) and withdraw from a cohort before their team is published. Nothing else.
import { audit, db, serve, str, UserError } from "../_shared/common.ts";
import { participantChange } from "../_shared/validate.ts";

async function signedInEmail(req: Request): Promise<string> {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = await db.auth.getUser(jwt);
  const email = data.user?.email?.toLowerCase();
  if (!email) throw new UserError("Please sign in again.");
  return email;
}

serve(async (req, b) => {
  const email = await signedInEmail(req);
  const change = participantChange(b);
  const { data: st } = await db.from("students").select("id, reference, cohort_id, status, team_id, github")
    .eq("email", email).eq("cohort_id", str(b.cohort_id, 40)).maybeSingle();
  if (!st || st.status === "withdrawn") throw new UserError("You are not registered for this cohort.");

  if (change.action === "update_github") {
    if (change.github === st.github) return { github: st.github };
    const { error } = await db.from("students").update({ github: change.github }).eq("id", st.id);
    if (error) throw error;
    await audit(email, "github_changed", st.reference, { from: st.github, to: change.github });
    return { github: change.github };
  }

  // withdraw
  if (st.team_id) {
    const { data: t } = await db.from("teams").select("status").eq("id", st.team_id).single();
    if (t?.status === "published") throw new UserError("Your team has been published. Email us and we'll sort it out with your team.");
  }
  await db.from("students").update({ status: "withdrawn", team_id: null, team_role: null }).eq("id", st.id);
  await audit(email, "withdrawn_self", st.reference, { reason: change.reason });
  return { status: "withdrawn" };
});
