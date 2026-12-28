// The text of every email the programme sends. Pure functions: email.ts does the sending.
import { firstName as first } from "./text.ts";
import { istLabel } from "./sessions.ts";

type S = Record<string, any>;
export type Mail = { subject: string; text: string };

const sign = (s: S) => `\n\nQuestions: ${s.contact}\n\nRTIH AI Centre of Excellence, Visakhapatnam`;
const learn = (s: S, c: S) => `${s.site_url ?? ""}/learn.html?c=${encodeURIComponent(c.id)}`;
const login = (s: S, c: S) => `${s.site_url ?? ""}/login.html?c=${encodeURIComponent(c.id)}`;
const fmtDay = (d: string | null | undefined) => {
  if (!d) return "to be announced";
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
};

export const emails = {
  /** st: student, col: college, c: cohort, s: settings */
  welcome: (st: S, col: S, c: S, s: S): Mail => ({
    subject: `${c.name}: you're registered (${st.reference})`,
    text: `Hi ${first(st.name)},

You're registered for ${c.name}. Your reference is ${st.reference}. There is no course fee.

The cohort starts on ${fmtDay(c.starts_on)}.

What happens next:
  1. After registration closes we form mixed teams of ${c.team_size ?? 4} from ${col.id === "other" ? "the students whose colleges aren't on our list" : col.name} and email you your team, teammates and role.
  2. Your team buys its own OpenAI API credit together. This is the one requirement to take part; teams spend about Rs 300 per person on average.
  3. Live sessions: ${c.session_info}. Each week's guide covers everything, so attending is optional. Recordings are posted afterwards.

Your login details, for your cohort page (session schedule, live-session links, recordings and announcements):
  Sign-in page: ${login(s, c)}
  Login email:  ${st.email}
  Password:     none. Enter your login email on the sign-in page and we'll email you a one-time sign-in link.

We'll use your GitHub profile (github.com/${st.github ?? ""}) for your team's repository and your certificate.${sign(s)}`,
  }),

  /** leader: the member who sets the team up (repository and API key). */
  team: (st: S, team: S, members: S[], leader: S, c: S, s: S): Mail => {
    const isLeader = st.id ? st.id === leader.id : st.email === leader.email;
    const invite = members.filter((m) => m !== leader && m.email !== leader.email).map((m) => m.github ?? `${m.name} (no GitHub username yet)`);
    if (s.github_checker) invite.push(`${s.github_checker} (the RTIH checker account)`);
    return {
      subject: `${c.name}: you're in ${team.name}`,
      text: `Hi ${first(st.name)},

Welcome to ${team.name}!

Your team:
${members.map((m) => `  - ${m.name}${m === leader || m.email === leader.email ? " (team leader)" : ""}, ${m.team_role ?? "member"}, ${m.email}, github.com/${m.github ?? "?"}${m.consent_share_phone ? `, +91 ${m.phone}` : ""}`).join("\n")}

Your role is ${st.team_role ?? "to be agreed with your team"}. Roles are a suggestion: swap them if you like, but every role needs one owner.

${isLeader ? "You are" : `${leader.name} is`} the team leader. Before week 1 starts (${fmtDay(c.starts_on)}), the team leader:
  1. Creates the team's GitHub repository and invites as collaborators:
${invite.map((x) => `       ${x}`).join("\n")}
  2. Sets up the team's OpenAI API key. Your team buys its own API credit together; teams spend about Rs 300 per person on average.
  3. Gives us the repository link and the key on the cohort page: ${learn(s, c)}
     We check that everyone is on the repository and that the key has credit, and show the result there.
${isLeader ? "" : "Accept the GitHub invitation when it arrives (github.com/notifications). "}The leader shares the key with teammates in private messages only. Never post it in a group chat, a screenshot or your repository.

Every week: meet as a team on Google Meet (20 minutes is enough) and upload a screenshot of the call on the cohort page.

Also:
  - Make a WhatsApp group for your team.
  - Week 1 guide: ${c.guide_link ?? "coming before the first session"}
  - Live sessions: ${c.session_info}${c.session_link ? `, ${c.session_link}` : ""}${sign(s)}`,
    };
  },

  key: (holder: S, team: S, key: string, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name} API key (keep private)`,
    text: `Hi ${first(holder.name)},

You look after the OpenAI API key for ${team.name}.

  API key: ${key}
  When your team's credit is used up, the key stops working.

Rules:
  - Share it with your teammates only in private messages, never in the group chat.
  - Keep it in a .env file that git ignores. Never commit it, screenshot it or put it in your deployed app.
  - If it leaks, tell us at once at ${s.contact} so we can replace it.

Delete this email once you have saved the key somewhere safe.${sign(s)}`,
  }),

  // ---------------------------------------------------------- team setup before week 1, and weekly check-ins
  // None of these ever contains an API key. st: the person it goes to.

  repoReady: (st: S, team: S, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name}'s repository is set up`,
    text: `Hi ${first(st.name)},

Everyone in ${team.name} is now a collaborator on your repository:
  ${team.repo_url}

One step left before week 1: ${team.key_status === "ok" ? "none, you're ready." : "your team leader adds the team's OpenAI API key on the cohort page."}
  ${learn(s, c)}${sign(s)}`,
  }),

  repoInvite: (st: S, team: S, c: S, s: S): Mail => ({
    subject: `${c.name}: accept the invitation to ${team.name}'s repository`,
    text: `Hi ${first(st.name)},

You are not a collaborator on ${team.name}'s repository yet:
  ${team.repo_url}

  1. Open github.com/notifications (or the invitation email from GitHub), signed in as ${st.github ?? "your GitHub account"}, and accept the invitation.
  2. On the cohort page, press "Check again" under GitHub repository: ${learn(s, c)}

No invitation? Ask your team leader to invite ${st.github ?? "you"}. If you use a different GitHub username, correct it under "Your details" on the cohort page first.${sign(s)}`,
  }),

  repoProblem: (leader: S, team: S, message: string, checker: string | null, c: S, s: S): Mail => ({
    subject: `${c.name}: we can't check ${team.name}'s repository yet`,
    text: `Hi ${first(leader.name)},

We tried to check ${team.repo_url ?? "your repository"}:
  ${message}
${checker ? `
Invite the RTIH checker account ${checker} as a collaborator (Settings > Collaborators > Add people), then press "Check again". We accept the invitation automatically.
` : ""}
Cohort page: ${learn(s, c)}${sign(s)}`,
  }),

  keyReady: (st: S, team: S, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name}'s OpenAI API key works`,
    text: `Hi ${first(st.name)},

${team.name}'s OpenAI API key (ending ${team.key_last4 ?? "…"}) works and its account has credit.

Your team leader shares the key with you in a private message. Keep it in your .env file; never post it in a group chat, a screenshot or the repository.

One step left before week 1: ${team.repo_status === "ok" ? "none, you're ready." : "every teammate on the GitHub repository."}
  ${learn(s, c)}${sign(s)}`,
  }),

  keyProblem: (leader: S, team: S, message: string, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name}'s OpenAI API key needs attention`,
    text: `Hi ${first(leader.name)},

We checked ${team.name}'s OpenAI API key (ending ${team.key_last4 ?? "…"}):
  ${message}

When it's fixed, press "Check again" under OpenAI API key on the cohort page, or add a new key there:
  ${learn(s, c)}${sign(s)}`,
  }),

  teamReady: (st: S, team: S, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name} is ready for week 1`,
    text: `Hi ${first(st.name)},

${team.name} is all set:
  - every teammate is a collaborator on ${team.repo_url}
  - the team's OpenAI API key works and has credit

Week 1 starts on ${fmtDay(c.starts_on)}. Guide: ${c.guide_link ?? "coming before the first session"}
Every week, hold a short team call on Google Meet and upload a screenshot of it on the cohort page:
  ${learn(s, c)}${sign(s)}`,
  }),

  /** To every member of a team that is not ready; isLeader changes who is asked to do what. */
  setupReminder: (st: S, team: S, leader: S, left: string[], c: S, s: S): Mail => {
    const isLeader = st.id ? st.id === leader.id : st.email === leader.email;
    return {
      subject: `${c.name}: ${team.name} is not ready for week 1 yet`,
      text: `Hi ${first(st.name)},

Week 1 starts on ${fmtDay(c.starts_on)}, and ${team.name} still has ${left.length === 1 ? "one thing" : `${left.length} things`} to do:
${left.map((x, i) => `  ${i + 1}. ${x}`).join("\n")}

${isLeader ? "You are the team leader, so most of this is yours." : `${leader.name} is your team leader; help them finish.`} Everything is on the cohort page, which shows what we found each time you check:
  ${learn(s, c)}${sign(s)}`,
    };
  },

  checkinReceived: (st: S, team: S, week: number, by: string, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name}'s week ${week} call is in`,
    text: `Hi ${first(st.name)},

${by} uploaded ${team.name}'s screenshot of your week ${week} team call. Nothing else to do for this week's check-in.

See it on the cohort page: ${learn(s, c)}${sign(s)}`,
  }),

  checkinReminder: (st: S, team: S, week: number, c: S, s: S): Mail => ({
    subject: `${c.name}: upload ${team.name}'s week ${week} call`,
    text: `Hi ${first(st.name)},

We haven't had ${team.name}'s screenshot of your week ${week} team call yet. Meet as a team on Google Meet (20 minutes is enough), take a screenshot with everyone showing, and upload it on the cohort page. Anyone in the team can upload it.
  ${learn(s, c)}${sign(s)}`,
  }),

  leaderChanged: (st: S, team: S, leader: S, c: S, s: S): Mail => {
    const isLeader = st.id ? st.id === leader.id : st.email === leader.email;
    return {
      subject: `${c.name}: ${team.name} has a new team leader`,
      text: `Hi ${first(st.name)},

${isLeader ? "You are now" : `${leader.name} is now`} ${team.name}'s team leader. The leader adds the team's GitHub repository and OpenAI API key on the cohort page, and looks after the key.
  ${learn(s, c)}${sign(s)}`,
    };
  },

  withdrawn: (st: S, c: S, s: S): Mail => ({
    subject: `${c.name}: you have withdrawn (${st.reference})`,
    text: `Hi ${first(st.name)},

You are no longer registered for ${c.name}, and you won't be put in a team. If this is a mistake, reply to this email${c.status === "open" ? " or register again" : ""}.${sign(s)}`,
  }),

  /**
   * A team's weekly feedback, to each member. tw: the team_weeks row; mine: this member's member_weeks row (or
   * null). Scores and ranks are not in the email: the cohort page shows the score, and nobody sees a rank.
   */
  weeklyFeedback: (st: S, team: S, tw: S, mine: S | null, c: S, s: S): Mail => {
    const f = tw.feedback ?? {};
    const label: Record<string, string> = { on_time: "on time", late: "late (fixed by Wednesday)", pending: "missing: merge it by Wednesday 11:59 pm IST", missing: "missed" };
    const bullets = (title: string, xs: unknown) => Array.isArray(xs) && xs.length ? `\n${title}\n${xs.map((x) => `  - ${x}`).join("\n")}\n` : "";
    const items = (tw.deliverables ?? []) as S[];
    return {
      subject: `${c.name}: ${team.name}'s week ${tw.week} feedback`,
      text: `Hi ${first(st.name)},

Here is how week ${tw.week} went for ${team.name}, from what was merged into main by the Saturday deadline.
${f.summary ? `\n${f.summary}\n` : ""}${items.length ? `\nDeliverables\n${items.map((i) => `  - ${i.name}: ${label[i.status] ?? i.status}`).join("\n")}\n` : ""}${bullets("What went well", f.good)}${bullets("What is missing", f.missing)}${bullets("Next steps", f.next)}
${mine ? mine.rule_met
  ? `You met this week's rule: ${mine.merged_prs} merged pull request${mine.merged_prs === 1 ? "" : "s"} and ${mine.reviews} review${mine.reviews === 1 ? "" : "s"}.`
  : `You did not meet this week's rule of 1 merged pull request and 1 review (you had ${mine.merged_prs} and ${mine.reviews}). Missing it in two weeks rules you out of the Distinction certificate.`
  : ""}

Your team's score so far and the full feedback are on the cohort page:
  ${learn(s, c)}${sign(s)}`,
    };
  },

  /** To each member of a team selected to present at RTIH, with whether they personally get the Distinction. */
  selected: (st: S, team: S, members: S[], distinction: boolean, c: S, s: S): Mail => ({
    subject: `${c.name}: ${team.name} is selected to present at RTIH`,
    text: `Hi ${first(st.name)},

Congratulations: after the final judging, ${team.name} is one of the top teams of ${c.name} and is selected to present your app at RTIH, Visakhapatnam.

${distinction
  ? "You will receive the Distinction certificate."
  : "Your team's work earns the Distinction, but you personally didn't meet the weekly rule (1 merged pull request and 1 review) in enough weeks, so your certificate is the completion certificate. If you think this is wrong, reply to this email."}

Your team: ${members.map((m) => m.name).join(", ")}.

We will email the date, time and venue of the presentations, and what to bring, soon. Top teams are also recommended to RTIH-incubated startups hiring interns.

Your cohort page: ${learn(s, c)}${sign(s)}`,
  }),

  /** One email to the whole cohort (sent as individual emails, so nobody sees the other addresses). */
  sessionReminder: (st: S, se: S, c: S, s: S): Mail => ({
    subject: `${c.name}: ${se.title}, ${se.starts_at ? istLabel(se.starts_at) : "soon"}`,
    text: `Hi ${first(st.name)},

${se.title}
  When: ${se.starts_at ? istLabel(se.starts_at) : "to be announced"} (${se.duration_min ?? 60} minutes)
  Join: ${se.join_url ?? c.session_link ?? `the link on ${learn(s, c)}`}
${se.summary ? `\n${se.summary}\n` : ""}
Attending is optional. The recording will be on your cohort page afterwards: ${learn(s, c)}${sign(s)}`,
  }),

  recording: (st: S, se: S, c: S, s: S): Mail => ({
    subject: `${c.name}: recording of ${se.title}`,
    text: `Hi ${first(st.name)},

The recording of "${se.title}" is up.

  Watch: ${learn(s, c)}
${se.resources_url ? `  Slides and code: ${se.resources_url}\n` : ""}
Sign in with this email address to watch it.${sign(s)}`,
  }),

  announcement: (st: S, a: S, c: S, s: S): Mail => ({
    subject: `${c.name}: ${a.title}`,
    text: `Hi ${first(st.name)},

${a.body}

All announcements: ${learn(s, c)}${sign(s)}`,
  }),

  /** An email an admin wrote, to one student or many. m: { subject, body } */
  message: (st: S, m: S, c: S, s: S): Mail => ({
    subject: `${c.name}: ${m.subject}`,
    text: `Hi ${first(st.name)},

${m.body}${sign(s)}`,
  }),
};
