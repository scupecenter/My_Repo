import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AI_ACTION_MODES, useAiActionsSettings, useSetAiActionsSettings,
  type AiActionCapability, type AiActionMode, type AiActionsSettings,
} from '@/api/aiActions';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { StatusChip } from '@/components/ui/StatusChip';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > AI > Actions Governance: the schema-driven block over the
 * existing AI Settings (the settings key matrix of #4398 stays the registry;
 * this section edits only the ai.actions.* values through their own door).
 * Off by default (ai.actions.enabled=false). Each capability carries a mode;
 * the auto-allowlist and the auto mode are offered only for a low-risk,
 * reversible capability, and the form keeps that invariant while editing
 * (un-allowlisting an auto capability drops it back to confirm) — the server
 * enforces the same rule on save. Caps, the proposal TTL (24h) and the undo
 * window (60m) are plain numbers from the schema below. Saved with a reason
 * and If-Match, like every other AI Settings block.
 */

interface NumberField {
  key: string;
  labelKey: string;
  min: number;
  max: number;
  get: (s: AiActionsSettings) => number;
  set: (s: AiActionsSettings, v: number) => AiActionsSettings;
}

const NUMBER_FIELDS: NumberField[] = [
  {
    key: 'per-user-cap', labelKey: 'aiactions.set_per_user_cap', min: 1, max: 500,
    get: (s) => s.caps.per_user_daily,
    set: (s, v) => ({ ...s, caps: { ...s.caps, per_user_daily: v } }),
  },
  {
    key: 'global-cap', labelKey: 'aiactions.set_global_cap', min: 1, max: 50000,
    get: (s) => s.caps.global_daily,
    set: (s, v) => ({ ...s, caps: { ...s.caps, global_daily: v } }),
  },
  {
    key: 'per-project-cap', labelKey: 'aiactions.set_per_project_cap', min: 1, max: 5000,
    get: (s) => s.caps.per_project_daily,
    set: (s, v) => ({ ...s, caps: { ...s.caps, per_project_daily: v } }),
  },
  {
    key: 'proposal-ttl', labelKey: 'aiactions.set_proposal_ttl', min: 1, max: 168,
    get: (s) => s.proposal_ttl_hours,
    set: (s, v) => ({ ...s, proposal_ttl_hours: v }),
  },
  {
    key: 'undo-window', labelKey: 'aiactions.set_undo_window', min: 0, max: 1440,
    get: (s) => s.undo_window_minutes,
    set: (s, v) => ({ ...s, undo_window_minutes: v }),
  },
];

/** The server catalogue drives the rows; without one, fall back to the configured keys, treated as medium/not reversible so auto stays closed. */
function catalogue(s: AiActionsSettings): AiActionCapability[] {
  if (s.capabilities?.length) return s.capabilities;
  const keys = [...new Set([...Object.keys(s.modes), ...s.auto_allowlist])];
  return keys.map((key) => ({ key, risk: 'medium' as const, reversible: false }));
}

const autoAllowed = (c: AiActionCapability) => c.risk === 'low' && c.reversible && !c.proposal_only;
/** Proposal-only (170-172): off/propose are the only modes ever offered. */
const modeAllowed = (c: AiActionCapability, m: AiActionMode) =>
  !c.proposal_only || m === 'off' || m === 'propose';

export function AiActionsGovernanceSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAiActionsSettings();
  const set = useSetAiActionsSettings();
  const [draft, setDraft] = useState<AiActionsSettings | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  if (q.isError) {
    return (
      <div className="card space-y-2 p-3" data-testid="aiactset-error">
        <h3 className="font-medium">{t('aiactions.set_title')}</h3>
        <p className="text-sm text-danger" role="alert">{errText(q.error, t)}</p>
      </div>
    );
  }
  if (!q.data) return <QueryFallback queries={[q]} testid="aiactset-loading" />;
  if (q.data.can_edit === false) return null;
  const cur = q.data.settings;
  const cfg = draft ?? cur;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(cur);
  const caps = catalogue(cfg);
  const ok = NUMBER_FIELDS.every((f) => {
    const v = f.get(cfg);
    return Number.isInteger(v) && v >= f.min && v <= f.max;
  }) && cfg.auto_allowlist.every((key) => {
    const c = caps.find((x) => x.key === key);
    return !!c && autoAllowed(c);
  }) && Object.entries(cfg.modes).every(([key, mode]) => mode !== 'auto' || cfg.auto_allowlist.includes(key))
  && caps.every((c) => modeAllowed(c, cfg.modes[c.key] ?? 'propose'));

  const setMode = (c: AiActionCapability, mode: AiActionMode) => {
    if (!modeAllowed(c, mode)) return;
    if (mode === 'auto' && !autoAllowed(c)) return;
    setDraft({
      ...cfg,
      modes: { ...cfg.modes, [c.key]: mode },
      auto_allowlist: mode === 'auto' && !cfg.auto_allowlist.includes(c.key)
        ? [...cfg.auto_allowlist, c.key] : cfg.auto_allowlist,
    });
  };
  const setAllowlisted = (c: AiActionCapability, on: boolean) => {
    if (on && !autoAllowed(c)) return;
    setDraft({
      ...cfg,
      auto_allowlist: on
        ? [...new Set([...cfg.auto_allowlist, c.key])]
        : cfg.auto_allowlist.filter((k) => k !== c.key),
      modes: !on && cfg.modes[c.key] === 'auto'
        ? { ...cfg.modes, [c.key]: 'confirm' as AiActionMode } : cfg.modes,
    });
  };

  return (
    <div className="card space-y-3 p-3" data-testid="aiactset">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <h3 className="font-medium">{t('aiactions.set_title')}</h3>
      <p className="text-sm text-mute">{t('aiactions.set_note')}</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" data-testid="aiactset-enabled" checked={cfg.enabled}
          onChange={(e) => setDraft({ ...cfg, enabled: e.target.checked })} />
        {t('aiactions.set_enabled')}
      </label>

      {caps.length === 0 ? (
        <p className="text-sm text-mute" data-testid="aiactset-no-capabilities">{t('aiactions.set_no_capabilities')}</p>
      ) : (
        <ul className="space-y-2">
          {caps.map((c) => (
            <li key={c.key} className="flex flex-wrap items-center gap-3" data-testid={`aiactset-cap-${c.key}`}>
              <span className="min-w-40 font-medium">{c.label ?? c.key}</span>
              <StatusChip tone={c.risk === 'low' ? 'done' : 'wait'}>{t(`aiactions.risk_${c.risk}`)}</StatusChip>
              {c.proposal_only && (
                <StatusChip tone="wait" data-testid={`aiactset-proposal-only-${c.key}`}>{t('aiactions.proposal_only')}</StatusChip>
              )}
              <span className="text-xs text-mute">{c.reversible ? t('aiactions.reversible') : t('aiactions.not_reversible')}</span>
              <label className="flex items-center gap-1 text-sm">{t('aiactions.mode')}
                <Select className="input w-44" data-testid={`aiactset-mode-${c.key}`}
                  value={cfg.modes[c.key] ?? 'propose'}
                  options={AI_ACTION_MODES.map((m) => ({
                    value: m,
                    label: t(`aiactions.mode_${m}`),
                    disabled: !modeAllowed(c, m) || (m === 'auto' && !autoAllowed(c)),
                  }))}
                  onChange={(e) => setMode(c, e.target.value as AiActionMode)} />
              </label>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" data-testid={`aiactset-auto-${c.key}`}
                  checked={cfg.auto_allowlist.includes(c.key)} disabled={!autoAllowed(c)}
                  onChange={(e) => setAllowlisted(c, e.target.checked)} />
                {t('aiactions.set_auto_allowlist')}
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-mute">{t('aiactions.set_auto_note')}</p>

      <div className="flex flex-wrap gap-4">
        {NUMBER_FIELDS.map((f) => (
          <label key={f.key} className="space-y-1 text-sm">
            <span>{t(f.labelKey)}</span>
            <input className="input w-28" dir="ltr" type="number" min={f.min} max={f.max} step={1}
              data-testid={`aiactset-${f.key}`} value={f.get(cfg)}
              onChange={(e) => setDraft(f.set(cfg, Number(e.target.value)))} />
          </label>
        ))}
      </div>

      <button type="button" className="btn btn-primary" data-testid="aiactset-save" disabled={!dirty || !ok}
        onClick={() => setSaveOpen(true)}>{t('aiactions.set_save')}</button>
      <FormDialog open={saveOpen} onClose={() => setSaveOpen(false)} title={t('aiactions.set_title')}
        testid="aiactset-dialog" busy={set.isPending}
        error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiactions.set_save')}
        onSubmit={(reason) => set.mutate(
          { version: q.data?.version, settings: cfg, reason },
          { onSuccess: () => { toast(t('settings.audited')); setSaveOpen(false); setDraft(null); } },
        )} />
    </div>
  );
}
