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
  1. After registration closes we form mixed teams of ${c.team_size ?? 4} from ${col.name} and email you your team, teammates and role.
  2. Your team buys its own OpenAI API credit together. This is the one requirement to take part; teams spend about Rs 300 per person on average.
  3. Live sessions: ${c.session_info}. Each week's guide covers everything, so attending is optional. Recordings are posted afterwards.

Your login details, for your cohort page (session schedule, live-session links, recordings and announcements):
  Sign-in page: ${login(s, c)}
  Login email:  ${st.email}
  Password:     none. Enter your login email on the sign-in page and we'll email you a one-time sign-in link.

We'll use your GitHub profile (github.com/${st.github ?? ""}) for your team's repository and your certificate.${sign(s)}`,
  }),

  team: (st: S, team: S, members: S[], holder: S, c: S, s: S): Mail => ({
    subject: `${c.name}: you're in ${team.name}`,
    text: `Hi ${first(st.name)},

Welcome to ${team.name}!

Your team:
${members.map((m) => `  - ${m.name} (${m.team_role ?? "member"}), ${m.email}${m.consent_share_phone ? `, +91 ${m.phone}` : ""}`).join("\n")}

Your role is ${st.team_role ?? "to be agreed with your team"}. Roles are a suggestion: swap them if you like, but every role needs one owner.

Your team's OpenAI API key goes to ${holder.name}, who looks after it. They will share it with you privately. Never post the key in a group chat, a screenshot or your repository.

How to start:
  1. Make a WhatsApp group for your team and agree a time for a 20-minute weekly call.
  2. Buy your team's OpenAI API credit together. This is the one requirement to take part; teams spend about Rs 300 per person on average.
  3. Week 1 guide: ${c.guide_link ?? "coming before the first session"}
  4. Live sessions: ${c.session_info}${c.session_link ? `, ${c.session_link}` : ""}
  5. Schedule and recordings: ${learn(s, c)}${sign(s)}`,
  }),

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
};
