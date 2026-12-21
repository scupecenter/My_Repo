/** Due-date overdue reminders and escalation (9886). Pure helpers; the database scan is due_date_escalation_scan(). */
export interface DueDateEscalationPolicy {
  enabled: boolean; overdue_days: number[]; escalate_after_days: number;
  quiet_start: number; quiet_end: number;
  channels: { in_app: boolean; email: boolean; push: boolean };
}
export const DUE_DATE_ESCALATION_DEFAULT: DueDateEscalationPolicy = {
  enabled: false, overdue_days: [1, 3, 7], escalate_after_days: 3, quiet_start: 22, quiet_end: 7,
  channels: { in_app: true, email: false, push: false },
};
export const DUE_DATE_LABELS = { en: 'Due date reminders', ar: 'تذكيرات تواريخ الاستحقاق' } as const;

export function inQuietHours(hour: number, policy: DueDateEscalationPolicy): boolean {
  if (policy.quiet_start === policy.quiet_end) return false;
  return policy.quiet_start < policy.quiet_end
    ? hour >= policy.quiet_start && hour < policy.quiet_end
    : hour >= policy.quiet_start || hour < policy.quiet_end;
}
export function overdueAction(daysOverdue: number, hour: number, policy: DueDateEscalationPolicy) {
  const active = policy.enabled && policy.channels.in_app && !inQuietHours(hour, policy) && policy.overdue_days.includes(daysOverdue);
  return { notify_holder: active, escalate: active && daysOverdue >= policy.escalate_after_days };
}
