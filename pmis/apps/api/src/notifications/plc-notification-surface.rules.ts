/**
 * PLC-130 (notification surface slice): PLC events notify once per recipient,
 * root event, channel and template; redelivery never duplicates, escalation is
 * a new event only after its SLA, and sensitive values are masked. Off by
 * default; the unified notifications unit owns delivery, this is only the
 * PLC event-to-notification contract.
 */
export const PLC_NOTIFICATION_EVENTS = ['gate_due', 'gate_decision', 'milestone_late', 'tolerance_breach', 'condition_open', 'exception_expiring', 'draft_returned'] as const;
export type PlcNotificationEvent = (typeof PLC_NOTIFICATION_EVENTS)[number];
export const PLC_NOTIFICATION_DEFAULTS = { enabled: false, channels: [] as string[], mask_sensitive: true } as const;

export function plcNotificationKey(p: { recipient_id: string; root_event_id: string; channel: string; template: string }): string {
  return [p.recipient_id, p.root_event_id, p.channel, p.template].map(encodeURIComponent).join(':');
}
/** Returns the notifications to create: duplicates (same key already sent) are
 *  dropped, disabled config or an unconfigured channel creates nothing. */
export function plcNotificationPlan(cfg: { enabled?: boolean; channels?: string[] },
  candidates: { recipient_id: string; root_event_id: string; channel: string; template: string; event: PlcNotificationEvent }[],
  already_sent_keys: string[]): { create: string[]; skipped_duplicates: string[] } {
  const create: string[] = []; const skipped: string[] = []; const seen = new Set(already_sent_keys);
  if (cfg.enabled !== true) return { create, skipped_duplicates: skipped };
  for (const c of candidates) {
    if (!(cfg.channels ?? []).includes(c.channel)) continue;
    const key = plcNotificationKey(c);
    if (seen.has(key)) { skipped.push(key); continue; }
    seen.add(key); create.push(key);
  }
  return { create, skipped_duplicates: skipped };
}
/** Escalation is a new root event only once the SLA has passed. */
export function plcEscalationDue(sent_at: string, sla_hours: number, now: Date): boolean {
  return (now.getTime() - Date.parse(sent_at)) / 3_600_000 >= sla_hours;
}
export function plcMaskNotificationValue(value: string, sensitive: boolean): string {
  return sensitive ? '•••' : value;
}
