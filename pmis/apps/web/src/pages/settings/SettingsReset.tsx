import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "@/api/hooks";
import { useAllowSystemReset, useResetAll, useResetAllPreview, useResetSection, useSectionResetPreview, useSetAllowSystemReset, type SettingsResetEntry, type SettingsResetResult } from "@/api/settings";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** The sections a reset restores, as they travel in the URL (`<tab>-<section>`), mirroring settings_reset_catalogue(). */
export const RESETTABLE_SECTION_IDS = ['alerts-policy', 'data-values', 'screens-interface', 'workflow-idle'] as const;

/** The URL id of a section (`data-values` for the data tab's values section). */
export const toSectionId = (tab: string, section: string): string => `${tab}-${section}`;

/** True when the section has settings a reset restores. */
export const isResettableSection = (tab: string, section: string): boolean => (RESETTABLE_SECTION_IDS as readonly string[]).includes(toSectionId(tab, section));

/** A value as the preview shows it: a short JSON rendering. */
export const formatResetValue = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? '');

/** The countdown before a reset can be confirmed (5 seconds, the confirm default). Cancel is always available. */
export const RESET_COUNTDOWN_SECONDS = 5;

/** A reason is mandatory, at least 3 characters (the repo convention for audited changes). */
export const isResetReasonOk = (reason: string): boolean => reason.trim().length >= 3;

function ResetEntries({ entries }: { entries: SettingsResetEntry[] }) {
  const { t } = useTranslation();
  return (
    <table className="w-full text-sm" data-testid="settings-reset-entries">
      <thead>
        <tr className="text-start text-mute"><th>{t('settingsReset.key')}</th><th>{t('settingsReset.before')}</th><th>{t('settingsReset.after')}</th></tr>
      </thead>
      <tbody>
        {entries.map((e) => (
          <tr key={e.key} className="border-t border-line align-top">
            <td className="py-1 pe-2 font-mono text-xs">{e.field ? `${e.key} → ${e.field}` : e.key}</td>
            <td className="py-1 pe-2 break-all">{formatResetValue(e.before)}</td>
            <td className="py-1 break-all">{formatResetValue(e.after)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface ResetDialogViewProps {
  title: string;
  entries: SettingsResetEntry[];
  total: number;
  loading: boolean;
  loadError: unknown;
  busy: boolean;
  error: unknown;
  result: SettingsResetResult | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/**
 * One reset dialog: the dry-run preview (what would change, with the value now
 * and the shipped value), the mandatory reason, then a countdown confirm
 * (cancel is always available). A reset cannot be undone; the preview is the
 * last look before it happens.
 */
function ResetDialogView({ title, entries, total, loading, loadError, busy, error, result, onConfirm, onClose }: ResetDialogViewProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [arming, setArming] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!arming || seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [arming, seconds]);
  const reasonOk = isResetReasonOk(reason);
  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center bg-black/50 p-4" role="dialog" aria-label={title} data-testid="settings-reset-dialog">
      <div className="card max-h-[85vh] w-full max-w-2xl overflow-auto p-4">
        <h2 className="text-lg font-bold">{title}</h2>
        {result ? (
          <>
            <p className="mt-2" data-testid="settings-reset-done">{result.count > 0 ? t('settingsReset.done', { count: result.count }) : t('settingsReset.doneNone')}</p>
            <div className="mt-3 flex justify-end"><button type="button" className="btn" onClick={onClose}>{t('settingsReset.close')}</button></div>
          </>
        ) : (
          <>
            {loading && <p className="mt-2 text-mute">{t('settingsReset.loading')}</p>}
            {loadError && <p role="alert" className="mt-2 text-lateInk" data-testid="settings-reset-error">{errText(loadError, t)}</p>}
            {!loading && !loadError && (entries.length === 0 ? (
              <p className="mt-2" data-testid="settings-reset-empty">{t('settingsReset.previewEmpty')}</p>
            ) : (
              <>
                <p className="mt-2 text-sm text-mute">{t('settingsReset.arming', { count: total })}</p>
                <div className="mt-2"><ResetEntries entries={entries} /></div>
              </>
            ))}
            {error && <p role="alert" className="mt-2 text-lateInk" data-testid="settings-reset-error">{errText(error, t)}</p>}
            <label className="mt-3 block text-sm" htmlFor="settings-reset-reason">{t('settingsReset.reason')}</label>
            <input
              id="settings-reset-reason"
              type="text"
              className="input mt-1 w-full"
              data-testid="settings-reset-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('settingsReset.reasonHint')}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="btn" onClick={onClose}>{t('settingsReset.cancel')}</button>
              {arming ? (
                <button
                  type="button"
                  className="btn"
                  data-testid="settings-reset-confirm"
                  disabled={busy || seconds > 0}
                  onClick={() => onConfirm(reason)}
                >
                  {seconds > 0 ? t('settingsReset.confirmIn', { count: seconds }) : t('settingsReset.confirm')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  data-testid="settings-reset-arm"
                  disabled={!reasonOk || entries.length === 0 || busy || loading}
                  onClick={() => { setArming(true); setSeconds(RESET_COUNTDOWN_SECONDS); }}
                >
                  {title}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SectionResetDialog({ sectionId, onClose }: { sectionId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const preview = useSectionResetPreview(sectionId, true);
  const reset = useResetSection(sectionId);
  const [result, setResult] = useState<SettingsResetResult | null>(null);
  const entries = preview.data?.entries ?? [];
  return (
    <ResetDialogView
      title={t('settingsReset.dialogTitle')}
      entries={entries}
      total={entries.length}
      loading={preview.isPending}
      loadError={preview.error}
      busy={reset.isPending}
      error={reset.error}
      result={result}
      onConfirm={(reason) => reset.mutate({ reason }, { onSuccess: (r) => { toast(t('settings.audited')); setResult(r); } })}
      onClose={onClose}
    />
  );
}

function SystemResetDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const preview = useResetAllPreview(true);
  const reset = useResetAll();
  const [result, setResult] = useState<SettingsResetResult | null>(null);
  const entries = (preview.data?.sections ?? []).flatMap((s) => s.entries.map((e) => ({ ...e, key: `${s.section}: ${e.key}` })));
  return (
    <ResetDialogView
      title={t('settingsReset.dialogTitleAll')}
      entries={entries}
      total={entries.length}
      loading={preview.isPending}
      loadError={preview.error}
      busy={reset.isPending}
      error={reset.error}
      result={result}
      onConfirm={(reason) => reset.mutate({ reason }, { onSuccess: (r) => { toast(t('settings.audited')); setResult(r); } })}
      onClose={onClose}
    />
  );
}

/**
 * The reset button in a section header (C2-3): only on a section a reset
 * restores. It opens the dialog with the dry-run preview; the reset itself
 * needs a reason and a countdown confirm.
 */
export function SectionResetButton({ tab, section }: { tab: string; section: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!isResettableSection(tab, section)) return null;
  const sectionId = toSectionId(tab, section);
  return (
    <>
      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`settings-reset-section-${tab}-${section}`} onClick={() => setOpen(true)}>
        {t('settingsReset.resetSection')}
      </button>
      {open && <SectionResetDialog sectionId={sectionId} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The system reset on the settings home (C2-3, System Admins only): the gate
 * switch (whether a system reset is allowed at all, with its own mandatory
 * reason) and the button that resets every section at once.
 */
export function SystemResetCard() {
  const { t } = useTranslation();
  const me = useMe(true);
  const toast = useToast();
  const gate = useAllowSystemReset();
  const setGate = useSetAllowSystemReset();
  const [reason, setReason] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  if (!me.data?.is_system_admin) return null;
  const enabled = gate.data?.enabled ?? true;
  const reasonOk = isResetReasonOk(reason);
  return (
    <section className="card space-y-2 p-4" data-testid="settings-system-reset-card">
      <h2 className="font-bold">{t('settingsReset.systemTitle')}</h2>
      <p className="text-xs text-mute">{t('settingsReset.systemNote')}</p>
      <p className="text-sm" data-testid="settings-allow-system-reset-state">{enabled ? t('settingsReset.gateOn') : t('settingsReset.gateOff')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="block text-sm" htmlFor="settings-allow-system-reset-reason">{t('settingsReset.reason')}</label>
          <input
            id="settings-allow-system-reset-reason"
            type="text"
            className="input mt-1"
            data-testid="settings-allow-system-reset-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('settingsReset.reasonHint')}
          />
        </div>
        <button
          type="button"
          className="btn px-2 py-1 text-xs"
          data-testid="settings-allow-system-reset"
          aria-pressed={enabled}
          disabled={!reasonOk || setGate.isPending || gate.isPending}
          onClick={() => setGate.mutate({ enabled: !enabled, reason }, { onSuccess: () => { toast(t('settings.audited')); setReason(''); } })}
        >
          {enabled ? t('settingsReset.gateForbid') : t('settingsReset.gateAllow')}
        </button>
        <button
          type="button"
          className="btn px-2 py-1 text-xs"
          data-testid="settings-reset-all"
          disabled={!enabled}
          title={enabled ? undefined : t('settingsReset.gateOffNote')}
          onClick={() => setDialogOpen(true)}
        >
          {t('settingsReset.resetAll')}
        </button>
      </div>
      {!enabled && <p className="text-xs text-mute">{t('settingsReset.gateOffNote')}</p>}
      {setGate.isError && <p role="alert" className="text-lateInk" data-testid="settings-allow-system-reset-error">{errText(setGate.error, t)}</p>}
      {dialogOpen && <SystemResetDialog onClose={() => setDialogOpen(false)} />}
    </section>
  );
}
