// Public: a student registers for one cohort. Registration is free, so this is what gives them their place:
// they are saved as "confirmed" (ready for team formation), emailed a welcome, and given their reference.
import { db, getSettings, serve, str, UserError, verifyTurnstile } from "../_shared/common.ts";
import { closedReason, seatsLeft } from "../_shared/cohorts.ts";
import { emails, sendEmail } from "../_shared/email.ts";
import { registration } from "../_shared/validate.ts";

serve(async (req, b) => {
  const s = await getSettings();
  const st = registration(b);

  const { data: c } = await db.from("cohorts").select("*").eq("id", st.cohort_id).neq("status", "draft").maybeSingle();
  if (!c) throw new UserError("Choose the cohort you are registering for.");
  const closed = closedReason(c);
  if (closed) throw new UserError(closed);

  if (!(await verifyTurnstile(str(b.captcha, 4000), req.headers.get("x-forwarded-for")))) {
    throw new UserError("Please complete the check that you are not a robot, then try again.");
  }

  const { data: col } = await db.from("colleges").select("*").eq("id", st.college_id).eq("active", true).maybeSingle();
  if (!col) throw new UserError("Choose your college from the list.");

  // seats: the cohort's limit, then the college's limit within this cohort
  if (c.seat_limit) {
    const { count } = await db.from("students").select("id", { count: "exact", head: true })
      .eq("cohort_id", c.id).neq("status", "withdrawn");
    if (seatsLeft(c.seat_limit, count ?? 0) === 0) throw new UserError(`All seats in ${c.name} are taken. Contact ${s.contact} to join the waiting list.`);
  }
  if (col.seat_limit) {
    const { count } = await db.from("students").select("id", { count: "exact", head: true })
      .eq("cohort_id", c.id).eq("college_id", col.id).neq("status", "withdrawn");
    if (seatsLeft(col.seat_limit, count ?? 0) === 0) throw new UserError(`All seats for ${col.name} are taken. Contact ${s.contact} to join the waiting list.`);
  }

  const { data: row, error } = await db.from("students").insert({ ...st, status: "confirmed" })
    .select("id, reference, name, email, github, college_id, cohort_id").single();
  if (error) {
    if (error.code === "23505" && error.message.includes("students_email_uq")) {
      // Already registered for this cohort: resend their own details to their own inbox, reveal nothing here.
      const { data: old } = await db.from("students").select("id, reference, name, email, github, college_id, status")
        .eq("cohort_id", c.id).eq("email", st.email).single();
      // at most one resend per address every 15 minutes, so the form can't be used to flood an inbox
      const since = new Date(Date.now() - 15 * 60000).toISOString();
      const { count: recent } = await db.from("email_log").select("id", { count: "exact", head: true })
        .eq("to_email", st.email).eq("kind", "registered_again").gte("created_at", since);
      if (old && !recent && old.status !== "withdrawn") {
        const { data: oc } = await db.from("colleges").select("*").eq("id", old.college_id).single();
        const m = emails.welcome(old, oc ?? { name: "your college" }, c, s);
        await sendEmail("registered_again", st.email, m.subject, m.text, { student_id: old.id, college_id: old.college_id, cohort_id: c.id });
      }
      throw new UserError(`This email is already registered for ${c.name}. We've emailed its reference to that address (at most once every 15 minutes).`);
    }
    if (error.code === "23505" && error.message.includes("students_sid_uq")) {
      throw new UserError(`This student ID is already registered at ${st.college_other ?? col.name} for ${c.name}. If that's wrong, email ${s.contact}.`);
    }
    if (error.code === "23514") throw new UserError("Some details are not valid. Please check the form.");
    throw error;
  }

  const m = emails.welcome(row, col, c, s);
  const sent = await sendEmail("registered", st.email, m.subject, m.text, { student_id: row.id, college_id: col.id, cohort_id: c.id });

  // The place is theirs either way. If the email didn't go out, the page says so and shows the reference; staff
  // can send it again from the admin page (Emails > Resend welcome emails that didn't go out).
  return { reference: row.reference, cohort: c.name, emailed: sent === "sent" };
});
