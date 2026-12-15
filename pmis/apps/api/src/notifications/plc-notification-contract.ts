/**
 * PLC notification contract (carrier #3889, the notifications carrier) —
 * the notification half of PLC-074, PLC-088, PLC-097 and PLC-104.
 *
 * One notification per recipient + root event + channel + template: the
 * deterministic key below is what the sender dedupes on, so a redelivered
 * root event never sends twice. Entry into a breach notifies once; after
 * that only an escalation (a NEW root event, raised only after its SLA)
 * speaks again. Noise groups; a critical notification stays immediate.
 * Pure: no database, no send — the existing notification doors execute.
 */

function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function nonEmpty(v: string | undefined | null, msg: string): string {
  req(typeof v === 'string' && v.trim().length > 0, msg);
  return (v as string).trim();
}

export function plcNotificationDedupeKey(i: {
  recipientId: string; rootEventId: string; channel: string; templateCode: string;
}): string {
  return ['plc-notify', nonEmpty(i.recipientId, 'recipient required'),
    nonEmpty(i.rootEventId, 'root event required'),
    nonEmpty(i.channel, 'channel required'),
    nonEmpty(i.templateCode, 'template required')].join(':');
}

/** Decide a PLC notification send: duplicate key -> no second send;
 *  escalation is a new root event and only after its SLA has elapsed. */
export function plcNotificationDecision(i: {
  recipientId: string; rootEventId: string; channel: string; templateCode: string;
  sentKeys?: string[]; kind: 'entry' | 'escalation' | 'follow_up';
  slaElapsed?: boolean; critical?: boolean;
}): { decision: 'send' | 'duplicate_noop' | 'wait_sla'; dedupeKey: string; immediate: boolean } {
  const dedupeKey = plcNotificationDedupeKey(i);
  if ((i.sentKeys ?? []).includes(dedupeKey)) {
    return { decision: 'duplicate_noop', dedupeKey, immediate: false };
  }
  if (i.kind === 'escalation' && !i.slaElapsed) {
    return { decision: 'wait_sla', dedupeKey, immediate: false };
  }
  return { decision: 'send', dedupeKey, immediate: Boolean(i.critical) };
}

/** Group non-critical PLC notifications by recipient+template; critical
 *  ones are never swallowed by a group (PLC-097/104 noise control). */
export function plcNotificationGrouping<T extends {
  recipientId: string; templateCode: string; critical: boolean;
}>(items: T[]): { immediate: T[]; groups: Record<string, T[]> } {
  const immediate = items.filter((x) => x.critical);
  const groups: Record<string, T[]> = {};
  for (const x of items.filter((y) => !y.critical)) {
    const k = `${x.recipientId}:${x.templateCode}`;
    groups[k] = [...(groups[k] ?? []), x];
  }
  return { immediate, groups };
}
