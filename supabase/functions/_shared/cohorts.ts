// Where a cohort is in its life, from its status and dates. Used by the register function (can this
// student still register?) and mirrored in web/js/cohorts.js for the landing page. Pure functions.
import { todayIST } from "./text.ts";

export type CohortDates = {
  status: string;
  registration_deadline?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
};

/**
 * draft       not shown anywhere
 * registering status open and the deadline (if any) has not passed
 * starting    registration is over, the cohort has not started yet
 * running     between the start and end dates, or status running with no dates
 * completed   after the end date, or status completed
 * archived    hidden from the landing page, kept for records
 */
export type Phase = "draft" | "registering" | "starting" | "running" | "completed" | "archived";

export function phase(c: CohortDates, today: string = todayIST()): Phase {
  if (c.status === "draft") return "draft";
  if (c.status === "archived") return "archived";
  if (c.status === "completed") return "completed";
  if (c.ends_on && today > c.ends_on) return "completed";
  if (c.status === "open" && !(c.registration_deadline && today > c.registration_deadline)) return "registering";
  if (c.starts_on && today < c.starts_on) return "starting";
  return "running";
}

export const registrationOpen = (c: CohortDates, today?: string): boolean => phase(c, today) === "registering";

/** Why a student can't register, worded for them, or null when they can. */
export function closedReason(c: CohortDates & { name: string }, today?: string): string | null {
  switch (phase(c, today)) {
    case "registering": return null;
    case "draft": return "This cohort is not open yet.";
    case "starting":
    case "running": return `Registration for ${c.name} is closed.`;
    default: return `${c.name} has finished.`;
  }
}

/** Seats left in a cohort or college, or null when there is no limit. */
export const seatsLeft = (limit: number | null | undefined, taken: number): number | null =>
  limit ? Math.max(0, limit - taken) : null;

/** The week a date falls in (1 = the week starting on starts_on), or null outside the cohort. */
export function weekOf(c: CohortDates, day: string): number | null {
  if (!c.starts_on || day < c.starts_on) return null;
  if (c.ends_on && day > c.ends_on) return null;
  const ms = Date.parse(`${day}T00:00:00Z`) - Date.parse(`${c.starts_on}T00:00:00Z`);
  return Math.floor(ms / (7 * 86400000)) + 1;
}
