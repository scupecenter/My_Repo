import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';

/**
 * UX-7: live updates. An event says only THAT something changed, never what: a kind, a register key (records), an id, the id of the person who did it and
 * a time. No field value, title, name or count ever travels on the stream. The screen reacts by asking the normal, row-secured endpoint again.
 *   record    a register record changed (key + id)
 *   task      a workflow task changed (id)
 *   presence  somebody started or stopped editing a record or task (entity + key + id)
 * Before an event is written to a person's stream, the person's own visibility of that row is checked with the same rules the record or task screen uses
 * (the probe), so nobody learns that a row they may not see exists or changed.
 */
export interface LiveEvent {
  kind: 'record' | 'task' | 'presence';
  /** presence only: what is being edited */
  entity?: 'record' | 'task';
  /** register key of a record, also for presence on a record */
  key?: string;
  id: string;
  /** the user id of the person who caused it (an id, never a name) */
  by: string | null;
  at: string;
}

export type LiveProbe = (auth: AuthContext, ev: LiveEvent) => Promise<boolean>;

interface Sub {
  auth: AuthContext;
  send: (ev: LiveEvent) => void;
  probe: LiveProbe;
  seen: Map<string, number>;
}

/** Events for the same row inside this window are sent once (a save and its follow-up calls arrive as a burst). */
export const COALESCE_MS = 800;
export const MAX_SUBSCRIBERS = 400;

@Injectable()
export class LiveEventsService {
  private readonly subs = new Set<Sub>();

  get size(): number {
    return this.subs.size;
  }

  /** Registers a stream. Returns the function that ends it, or null when the process is at its limit (the screen then keeps its normal refresh). */
  subscribe(auth: AuthContext, send: (ev: LiveEvent) => void, probe: LiveProbe): (() => void) | null {
    if (this.subs.size >= MAX_SUBSCRIBERS) return null;
    const sub: Sub = { auth, send, probe, seen: new Map() };
    this.subs.add(sub);
    return () => {
      this.subs.delete(sub);
    };
  }

  /** Called after the change has committed. Never throws and never waits for a stream. */
  publish(ev: Omit<LiveEvent, 'at'>): void {
    const full: LiveEvent = { ...ev, at: new Date().toISOString() };
    for (const s of [...this.subs]) void this.deliver(s, full);
  }

  private async deliver(s: Sub, ev: LiveEvent): Promise<void> {
    try {
      const k = `${ev.kind}:${ev.entity ?? ''}:${ev.key ?? ''}:${ev.id}`;
      const now = Date.now();
      const last = s.seen.get(k);
      if (last !== undefined && now - last < COALESCE_MS) return;
      s.seen.set(k, now);
      if (s.seen.size > 500) for (const [key, t] of s.seen) if (now - t > COALESCE_MS) s.seen.delete(key);
      if (!this.subs.has(s)) return;
      if (!(await s.probe(s.auth, ev))) return;
      if (this.subs.has(s)) s.send(ev);
    } catch {
      // a failed check means nothing is sent: the screen's normal refresh still runs
    }
  }
}
