import { useEffect, useRef } from 'react';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { setTogglePush } from '@/lib/toggles';
import type { ToggleKey } from '@/lib/appearance';

/**
 * UX-13 phase 4: sends the small on/off display toggles to the profile (ui_prefs, contract 0.15.1403) when the person flips one. The old browser keys are
 * only a read fallback (see lib/toggles): they carry no user id, so they are never moved to the profile automatically - on a shared browser there is no
 * way to know whose they are. They stay untouched until the person makes an explicit migration choice (pending decision).
 * The administrator's personal-choice lock is respected: a refused change is dropped silently (the effective value from /me wins). Renders nothing.
 */
export function TogglesSync() {
  const q = useMyProfile();
  const save = useUpdateMyProfile();
  const version = useRef<number | null>(null);
  version.current = q.data?.version ?? version.current;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const saveRef = useRef(save); saveRef.current = save;

  const send = (patch: Record<string, 'on' | 'off'>) => {
    queue.current = queue.current.then(async () => {
      if (version.current === null) return;
      try {
        const p = await saveRef.current.mutateAsync({ version: version.current, patch: { ui_prefs: patch } });
        version.current = p.version;
      } catch { /* locked by the administrator or a stale version: the effective value from /me wins */ }
    });
  };

  useEffect(() => {
    setTogglePush((k: ToggleKey, on: boolean) => send({ [k]: on ? 'on' : 'off' }));
    return () => setTogglePush(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
