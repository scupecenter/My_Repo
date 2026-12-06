/** Technical Queries & Submittals SLA clock (8104). Pure helpers shared by screens and tests; the database scan is tech_queries_sla_scan(). */
export interface TechQueryPolicy {
  enabled: boolean;
  review_sla_days: number;
  warn_days: number[];
  block_linked_task: boolean;
  expiry_lead_days: number[];
  open_statuses: string[];
}
export const TECH_QUERY_POLICY_DEFAULT: TechQueryPolicy = {
  enabled: false, review_sla_days: 14, warn_days: [3, 1], block_linked_task: true,
  expiry_lead_days: [14, 7, 3, 1], open_statuses: ['Open', 'Submitted', 'Rejected'],
};
export const TECH_QUERY_LABELS = { en: 'Technical Queries & Submittals', ar: 'الاستفسارات الفنية والتسليمات' } as const;

export function techQuerySla(input: { status: string; submitted_date?: string | null; due_date?: string | null; task_code?: string | null }, policy: TechQueryPolicy, today: string) {
  const open = policy.open_statuses.includes(input.status);
  const slaDue = input.submitted_date ? addDays(input.submitted_date, policy.review_sla_days) : null;
  const due = input.due_date && slaDue ? (input.due_date < slaDue ? input.due_date : slaDue) : (input.due_date ?? slaDue);
  const daysLeft = due ? diffDays(today, due) : null;
  return {
    open, due_date: due, days_left: daysLeft,
    breached: open && daysLeft !== null && daysLeft < 0,
    warn: open && daysLeft !== null && (daysLeft < 0 || policy.warn_days.includes(daysLeft)),
    blocks_linked_task: policy.enabled && policy.block_linked_task && open && Boolean(input.task_code),
  };
}
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}
