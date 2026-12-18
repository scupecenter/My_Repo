import { useEffect, useState } from 'react';
import { useUiFeatures, type UiFeatures } from './uiFeatures';
import { disableFieldWorker, enableFieldWorker } from './fieldWorker';

/** Contract 0.15.340 (migration 0411): Field mode, a section of the interface features (Settings > Screens > Field mode). Off by default. */
export type UiFieldPwa = UiFeatures['field_pwa'];
export const FIELD_PWA_SEED: UiFieldPwa = { enabled: false, warehouse_outbox: false, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60, show_distance: true, distance_unit: 'km', conflict_enabled: false, conflict_auto_merge: false, conflict_manual_fields: [], conflict_attachment_fields: [], conflict_keep_both: true, conflict_notify_owner: true, conflict_max_retries: 5, conflict_backoff_base_seconds: 30, conflict_backoff_cap_seconds: 1800 };

/** 9949: the stored conflict-inbox settings of the field_pwa section, in the shape lib/offlineConflictRecovery reads. Off by default. */
export function conflictSettingsOf(cfg: UiFieldPwa) {
  return {
    enabled: cfg.conflict_enabled === true,
    autoMergeNonOverlapping: cfg.conflict_auto_merge === true,
    manualFields: cfg.conflict_manual_fields ?? [],
    attachmentFields: cfg.conflict_attachment_fields ?? [],
    keepBothVersions: cfg.conflict_keep_both !== false,
    notifyOnResolve: cfg.conflict_notify_owner !== false,
    maxRetries: cfg.conflict_max_retries ?? 5,
    backoffBaseSeconds: cfg.conflict_backoff_base_seconds ?? 30,
    backoffCapSeconds: cfg.conflict_backoff_cap_seconds ?? 1800,
  };
}

export function useFieldPwaSettings(): UiFieldPwa {
  const d = useUiFeatures().field_pwa as Partial<UiFieldPwa> | undefined;
  return { ...FIELD_PWA_SEED, ...d };
}

/** Registers the worker while the switch is on and removes it when it goes off (the shell cache goes with it). */
export function useFieldWorker(enabled: boolean) {
  useEffect(() => { void (enabled ? enableFieldWorker() : disableFieldWorker()); }, [enabled]);
}

/** navigator.onLine with its events: the browser's own signal; a failed request is still what decides (see fieldSync). */
export function useOnline(): boolean {
  const [on, setOn] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return on;
}
