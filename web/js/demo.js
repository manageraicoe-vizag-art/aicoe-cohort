// Sample cohorts shown while the site is not connected to Supabase (js/config.js still has placeholders),
// so the pages can be previewed and designed without a backend. Never used once the site is configured.

export const DEMO_COHORTS = [
  {
    id: 'ai-builders-jan-2027', name: 'AI Builders Cohort · January 2027', headline: '3 weeks. One live AI app.',
    summary: 'Collect your own data, build an AI assistant that answers from it, and ship it to the RTIH showcase for anyone to try.',
    status: 'open', registration_deadline: '2027-01-03', starts_on: '2027-01-10', ends_on: '2027-01-31', team_size: 4, sort: 0,
    session_info: 'Sundays, 11:00 am to 12:00 pm IST', session_link: null,
    outline: [
      { week: 1, label: 'Data', title: 'Build a search-ready database from your data' },
      { week: 2, label: 'RAG', title: 'Build an assistant that answers with sources' },
      { week: 3, label: 'Ship', title: 'Optimise it and publish it on the RTIH showcase' },
    ],
  },
  {
    id: 'agents-mar-2027', name: 'AI Agents Cohort · March 2027', headline: 'Agents that do real work.',
    summary: 'Give an assistant tools, memory and a job to do, then measure whether it does it well.',
    status: 'open', registration_deadline: '2027-02-28', starts_on: '2027-03-07', ends_on: '2027-04-04', team_size: 4, sort: 1,
    session_info: 'Sundays, 11:00 am to 12:00 pm IST', session_link: null,
    outline: [
      { week: 1, label: 'Tools', title: 'Let the model call your own functions' },
      { week: 2, label: 'Memory', title: 'Keep context across a long conversation' },
      { week: 3, label: 'Evals', title: 'Measure the agent on a test set you wrote' },
      { week: 4, label: 'Ship', title: 'Deploy it and present it at RTIH' },
    ],
  },
  {
    id: 'ai-foundations-nov-2026', name: 'AI Foundations · November 2026', headline: 'Python to your first model.',
    summary: 'A gentle start: Python, data and your first machine learning model, in four weekends.',
    status: 'completed', registration_deadline: '2026-10-25', starts_on: '2026-11-01', ends_on: '2026-11-29', team_size: 4, sort: 0,
    session_info: 'Sundays, 11:00 am to 12:00 pm IST', session_link: null, outline: [],
  },
];

const at = (date, time = '11:00') => new Date(`${date}T${time}:00+05:30`).toISOString();

/** Sample sessions for the demo cohort page (learn.html without Supabase). */
export const DEMO_SESSIONS = {
  'ai-builders-jan-2027': [
    { id: 'demo-0', week: null, title: 'Before you start: setting up Python and Git', kind: 'recorded', starts_at: null, duration_min: 25,
      recording_url: 'https://example.com/recordings/setup', resources_url: null, summary: 'Install Python, VS Code and Git, and make your first commit.', published: true },
    { id: 'demo-1', week: 1, title: 'Week 1 live: Data', kind: 'live', starts_at: at('2027-01-10'), duration_min: 60,
      recording_url: null, resources_url: null, summary: 'Collect your data and turn it into a search-ready database.', published: true },
    { id: 'demo-2', week: 2, title: 'Week 2 live: RAG', kind: 'live', starts_at: at('2027-01-17'), duration_min: 60,
      recording_url: null, resources_url: null, summary: 'Answer questions from your data, with sources.', published: true },
    { id: 'demo-3', week: 3, title: 'Week 3 live: Ship', kind: 'live', starts_at: at('2027-01-24'), duration_min: 60,
      recording_url: null, resources_url: null, summary: 'Make it fast and cheap, then publish it on the showcase.', published: true },
  ],
};

export const DEMO_ANNOUNCEMENTS = {
  'ai-builders-jan-2027': [
    { id: 'demo-a1', title: 'Teams are out', body: 'Check your email for your team, teammates and role. Make your WhatsApp group today.',
      pinned: true, created_at: '2027-01-05T10:00:00Z' },
  ],
};
