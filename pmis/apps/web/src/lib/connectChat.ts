/** Connect chat core helpers shared by web and the Capacitor mobile shell
 * (same screen): delivery state, conversation search and the offline
 * send queue. Pure logic; persistence rides mobile.ts storeValue
 * (Capacitor Preferences on native, localStorage on web). */

export type DeliveryStatus = 'sent' | 'delivered' | 'read';
export interface DeliveryStamp { delivered_at: string | null; read_at: string | null }

/** sent until a recipient device stamps delivered_at; read once any read_at lands. */
export function deliveryStatus(stamps: DeliveryStamp[]): DeliveryStatus {
  if (stamps.some((s) => s.read_at)) return 'read';
  if (stamps.some((s) => s.delivered_at)) return 'delivered';
  return 'sent';
}

export interface SearchableThread {
  subject: string;
  other?: { display_name: string } | null;
  participants?: { display_name: string }[];
}
/** Conversation search by title or participant name (case/diacritic-insensitive). */
export function filterThreadsBySearch<T extends SearchableThread>(rows: T[], query: string): T[] {
  const fold = (s: string) => s.normalize('NFKD').replace(/[\u064b-\u0652\u0670]/g, '').toLowerCase().trim();
  const q = fold(query);
  if (!q) return rows;
  return rows.filter((r) => fold(r.subject).includes(q)
    || (r.other ? fold(r.other.display_name).includes(q) : false)
    || (r.participants ?? []).some((p) => fold(p.display_name).includes(q)));
}

export interface OfflineMessage {
  client_message_id: string;
  thread_id: string;
  body: string;
  quoted_message_id?: string | null;
  attachment_ids?: string[];
  queued_at: string;
}
export const OFFLINE_QUEUE_KEY = 'connect-offline-queue-v1';
/** Enqueue once per client_message_id: a retry never duplicates the row. */
export function enqueueOffline(queue: OfflineMessage[], msg: OfflineMessage): OfflineMessage[] {
  return queue.some((m) => m.client_message_id === msg.client_message_id) ? queue : [...queue, msg];
}
export function parseOfflineQueue(raw: string | null): OfflineMessage[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((m): m is OfflineMessage => !!m && typeof m === 'object'
      && typeof (m as OfflineMessage).client_message_id === 'string'
      && typeof (m as OfflineMessage).thread_id === 'string'
      && typeof (m as OfflineMessage).body === 'string');
  } catch { return []; }
}
/** Flush in order; a failure keeps that message and everything after it queued. */
export async function flushOfflineQueue(
  queue: OfflineMessage[],
  send: (msg: OfflineMessage) => Promise<void>,
): Promise<OfflineMessage[]> {
  const left = [...queue];
  while (left.length) {
    try { await send(left[0]!); left.shift(); } catch { break; }
  }
  return left;
}
