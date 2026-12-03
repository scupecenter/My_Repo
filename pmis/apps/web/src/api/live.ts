import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { API_BASE } from './client';
import { useUiFeatures } from './uiFeatures';

/**
 * UX-7: live updates. One stream per signed-in screen (GET /live/stream, server-sent events). An event carries only ids (kind, register key, id, who, when);
 * the screen reacts by asking the normal, row-secured endpoints again, so no value ever travels on the stream. The normal refresh stays as the fallback:
 * when the stream is off (Settings), full or down, nothing else changes. Settings > Screens > Interface > Live updates switches it.
 */
export type LiveEvent = { kind: 'record' | 'task' | 'presence'; entity?: 'record' | 'task'; key?: string; id: string; by: string | null; at: string };

/** Reads the events of the text received so far; returns them with the unfinished rest. Pure, so it is tested without a network. */
export function parseSse(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const parts = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = parts.pop() ?? '';
  const events: { event: string; data: string }[] = [];
  for (const block of parts) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue; // a heartbeat comment
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (data.length || event !== 'message') events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

/** Which cached queries an event makes stale: the record or task itself, its lists, its history and comments. */
export function queryKeysFor(ev: LiveEvent): unknown[][] {
  if (ev.kind === 'record' && ev.key) {
    return [['register-record', ev.key, ev.id], ['register-records', ev.key], ['register-history', ev.key, ev.id], ['register-versions', ev.key, ev.id], ['register-comments', ev.key, ev.id]];
  }
  if (ev.kind === 'task') return [['task', ev.id], ['task-comments', ev.id], ['task-slots', ev.id], ['site-tasks'], ['my-day']];
  if (ev.kind === 'presence' && ev.entity) return [['edit-presence', ev.entity, ev.id]];
  return [];
}

type Listener = (ev: LiveEvent) => void;
const listeners = new Set<Listener>();
/** The screens that want to know about a change as it arrives (the conflict warning). */
export const onLiveEvent = (fn: Listener): (() => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((r) => {
  const t = setTimeout(r, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
});

async function openStream(signal: AbortSignal, onEvent: (ev: LiveEvent) => void): Promise<'ended' | 'full' | 'denied'> {
  const res = await fetch(`${API_BASE}/live/stream`, { credentials: 'include', headers: { Accept: 'text/event-stream', 'X-PMIS-Live': '1' }, signal });
  if (res.status === 401 || res.status === 403) return 'denied';
  if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return 'ended';
    const got = parseSse(buf + dec.decode(value, { stream: true }));
    buf = got.rest;
    for (const e of got.events) {
      if (e.event === 'full') return 'full';
      if (e.event === 'bye') return 'ended';
      if (e.event === 'change') { try { onEvent(JSON.parse(e.data) as LiveEvent); } catch { /* a broken line is skipped */ } }
    }
  }
}

/** Mount once for the signed-in app. Refreshes in one batch every 300 ms, so a burst of changes is one round of requests. */
export function useLiveUpdates(enabled: boolean): void {
  const qc = useQueryClient();
  const on = useUiFeatures().live?.enabled !== false && enabled;
  useEffect(() => {
    if (!on || typeof fetch === 'undefined' || typeof ReadableStream === 'undefined') return;
    const ctl = new AbortController();
    const pending = new Map<string, unknown[]>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (c: QueryClient) => { timer = null; for (const k of pending.values()) void c.invalidateQueries({ queryKey: k }); pending.clear(); };
    const handle = (ev: LiveEvent) => {
      for (const k of queryKeysFor(ev)) pending.set(JSON.stringify(k), k);
      timer ??= setTimeout(() => flush(qc), 300);
      for (const l of [...listeners]) l(ev);
    };
    void (async () => {
      let wait = 2_000;
      while (!ctl.signal.aborted) {
        try {
          const r = await openStream(ctl.signal, handle);
          if (r === 'denied') return;
          wait = r === 'full' ? 60_000 : 1_000; // a stream that ended normally opens again at once; a full process is tried again in a minute
        } catch {
          if (ctl.signal.aborted) return;
          wait = Math.min(wait * 2, 60_000);
        }
        await sleep(wait, ctl.signal);
      }
    })();
    return () => { ctl.abort(); if (timer) clearTimeout(timer); };
  }, [on, qc]);
}

/** UX-7 conflict warning: has somebody else changed this record or task since `active` turned on? Reset when it turns off or the row changes. */
export function useChangedByOthers(kind: 'record' | 'task', id: string, me: string | undefined, active: boolean): { changed: boolean; dismiss: () => void } {
  const [changed, setChanged] = useState(false);
  // reset when the row or the switch changes: adjust state during render, not in an effect
  const scope = `${kind}:${id}:${active}`;
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) { setSeen(scope); setChanged(false); }
  const meRef = useRef(me);
  useEffect(() => { meRef.current = me; }, [me]);
  useEffect(() => {
    if (!active || !id) return;
    return onLiveEvent((ev) => { if (ev.kind === kind && ev.id === id && ev.by !== meRef.current) setChanged(true); });
  }, [kind, id, active]);
  return { changed, dismiss: () => setChanged(false) };
}
