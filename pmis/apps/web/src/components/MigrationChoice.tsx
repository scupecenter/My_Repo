import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMyMemory, useMemoryOps } from '@/api/userMemory';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import {
  MIGRATION_DEFER_DAYS,
  legacyMigrationPayload,
  markMigration,
  migrationDue,
  setMigrationOpener,
  toggleImportPatch,
  type LegacyMigrationPayload,
} from '@/lib/migrationChoice';
import { setMigrationUser } from '@/lib/migrationState';
import { errText } from './FormDialog';

/**
 * UX-13 phase 6: the explicit, ownership-confirmed migration choice.
 * When this browser still holds legacy keys that carry no user id (record memory, recent filters, the toggle keys) the
 * signed-in person is asked once whether the data is theirs. "They are mine" imports it - the import is idempotent and a
 * value already on the server is kept (the server copy wins). "Not now" asks again after MIGRATION_DEFER_DAYS days;
 * "Leave them in this browser" is permanent for this account on this browser. Every marker is per account and per browser
 * (see lib/migrationChoice), so a decision here never suppresses the same account's open choice on another device, and one
 * account's choice never touches another account's data. Nothing is deleted in any path; the dialog can be reopened from
 * Profile > Appearance while this browser still holds legacy data. Rendered by the signed-in shell.
 *
 * The automatic offer is derived during render (no effect state): it shows only after the server answered (a failed load
 * never asks blindly), only while this account's marker on this browser is due, and only when legacy data exists. Because
 * the dialog is modal, the legacy keys cannot change while it is open, so the render-time snapshot stays accurate.
 */
export function MigrationChoice({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const mem = useMyMemory(true);
  const prof = useMyProfile();
  const ops = useMemoryOps();
  const saveProfile = useUpdateMyProfile();
  const [answered, setAnswered] = useState(false); // answered on this mount; the marker carries it across loads
  const [manual, setManual] = useState<LegacyMigrationPayload | null>(null); // reopened from Profile > Appearance
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Binds the signed-in account as the owner of the per-browser decision state (see lib/migrationState): the
  // legacy keys may be read or written (motion/nav dual-write) only after THIS account confirms ownership on THIS browser.
  useEffect(() => {
    setMigrationUser(userId);
    return () => setMigrationUser(null);
  }, [userId]);

  // Manual reopen from Profile > Appearance, whatever the marker says, while this browser still holds legacy data.
  useEffect(() => {
    setMigrationOpener(() => { const p = legacyMigrationPayload(); if (p) { setErr(null); setManual(p); } });
    return () => setMigrationOpener(null);
  }, []);

  const auto = !answered && mem.isSuccess && prof.isSuccess && migrationDue(userId) ? legacyMigrationPayload() : null;
  const view = manual ?? auto;
  if (!view) return null;

  const filterCount = Object.keys(view.memory).filter((k) => k.startsWith('recent_filters.')).length;
  const parts: string[] = [];
  if (view.memory.records) parts.push(t('migration.summary_records'));
  if (filterCount) parts.push(t('migration.summary_filters', { count: filterCount }));
  if (view.offToggles.length) parts.push(t('migration.summary_toggles', { count: view.offToggles.length }));

  const close = (m: Parameters<typeof markMigration>[1]) => { markMigration(userId, m); setAnswered(true); setManual(null); };

  const confirm = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (Object.keys(view.memory).length) await ops.importMemory.mutateAsync(view.memory);
      const p = prof.data;
      if (p && view.offToggles.length) {
        const patch = toggleImportPatch(view.offToggles, (p.ui_prefs ?? {}) as Record<string, unknown>);
        // Like TogglesSync, a change the administrator locked is dropped silently: the effective server value wins,
        // which is exactly "the server copy wins". The memory import above is the part that must succeed.
        if (Object.keys(patch).length) await saveProfile.mutateAsync({ version: p.version, patch: { ui_prefs: patch } }).catch((err: unknown) => { console.warn('[p1] swallowed error in MigrationChoice.tsx:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      }
      close({ state: 'imported', at: Date.now() });
    } catch (e) {
      // Nothing is marked, so a later load offers the choice again; the legacy keys stay untouched either way.
      setErr(errText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open modal>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-[2px]" />
        <Dialog.Content data-testid="migration-choice"
          onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}
          className="card fixed inset-x-0 top-[12vh] z-[100] mx-auto max-h-[80vh] w-[min(560px,94vw)] space-y-3 overflow-y-auto p-5">
          <Dialog.Title className="text-lg font-bold" data-testid="migration-title">{t('migration.title')}</Dialog.Title>
          <Dialog.Description className="text-sm text-mute" data-testid="migration-body">
            {t('migration.body', { summary: parts.join(t('migration.summary_join')) })}
          </Dialog.Description>
          <p className="text-xs text-mute" data-testid="migration-note">{t('migration.note', { days: MIGRATION_DEFER_DAYS })}</p>
          {err && <p role="alert" data-testid="migration-error" className="text-lateInk">{err}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button className="btn" data-testid="migration-decline" disabled={busy} onClick={() => close({ state: 'declined', at: Date.now() })}>{t('migration.decline')}</button>
            <button className="btn" data-testid="migration-defer" disabled={busy} onClick={() => close({ state: 'deferred', until: Date.now() + MIGRATION_DEFER_DAYS * 86_400_000 })}>{t('migration.defer')}</button>
            <button className="btn btn-accent" data-testid="migration-import" disabled={busy} onClick={() => void confirm()}>{t('migration.import')}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
