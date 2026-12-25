import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry, type SettingsRegistryItem } from '@/api/settingsRegistry';
import { useGridPowerParity, useSetGridPowerParity } from '@/api/p4c';
import { errText, FormDialog } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * The three keys that were declared 'no screen' in the registry (9639) get their proper admin cards here
 * (9642), each in the section where an admin looks for it. Every card reads the declared row from
 * GET /settings/registry (default, current value, audit policy) and writes the global layer through the
 * one write door (PUT /settings/engine/value) with a reason and If-Match; the database validates against
 * the declaration, audits the change, and a declared step-up is answered by the client's step-up handler.
 * The off/safe defaults are unchanged: nothing applies until an admin saves.
 */
function useRegistryKey(key: string) {
  const q = useSettingsRegistry();
  const item = q.data?.items.find((i) => i.key === key);
  return { q, item };
}

function CardShell({ testid, title, note, q, item, children }: {
  testid: string;
  title: string;
  note: string;
  q: ReturnType<typeof useSettingsRegistry>;
  item: SettingsRegistryItem | undefined;
  children: (item: SettingsRegistryItem) => ReactNode;
}) {
  const { t } = useTranslation();
  if (q.isError && (q.error as { status?: number }).status === 403)
    return <section className="card p-4" data-testid={`${testid}-readonly`}><p className="text-sm text-mute">{t('registryCards.readonly')}</p></section>;
  if (q.isError)
    return <p role="alert" className="card p-4 text-lateInk" data-testid={`${testid}-error`}>{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid={`${testid}-loading`} />;
  if (!item)
    return <p role="alert" className="card p-4 text-lateInk" data-testid={`${testid}-missing`}>{t('registryCards.missing')}</p>;
  return (
    <section className="card space-y-3 p-4" data-testid={testid}>
      <div>
        <h2 className="font-bold">{title}</h2>
        <p className="text-sm text-mute">{note}</p>
      </div>
      {children(item)}
    </section>
  );
}

function SaveDialog({ testid, title, open, onClose, busy, error, danger, disabled, onSubmit, children }: {
  testid: string;
  title: string;
  open: boolean;
  onClose: () => void;
  busy: boolean;
  error: unknown;
  danger?: boolean;
  disabled?: boolean;
  onSubmit: (reason: string) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <FormDialog open onClose={onClose} testid={`${testid}-dialog`} title={title} busy={busy} danger={danger} disabled={disabled}
      error={error ? errText(error, t) : null} onSubmit={onSubmit}>
      {children}
    </FormDialog>
  );
}

/** require_mfa: MFA required at sign-in and step-up. Off by default; step-up + confirmation declared. */
export function RequireMfaCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('require_mfa');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="require-mfa" title={t('registryCards.mfa_title')} note={t('registryCards.mfa_note')} q={q} item={item}>
      {(it) => {
        const cur = it.current_value === true;
        const v = draft ?? cur;
        const dirty = v !== cur;
        return (
          <>
            <label aria-label={t('registryCards.mfa_enable')} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid="require-mfa-enabled" checked={v} onChange={(e) => setDraft(e.target.checked)} />
              <span><span className="font-semibold">{t('registryCards.mfa_enable')}</span>
                <span className="block text-xs text-mute">{t('registryCards.mfa_hint')}</span></span>
            </label>
            <p className="text-xs text-mute" data-testid="require-mfa-default">{t('registryCards.default_off')}</p>
            <button className="btn btn-accent" data-testid="require-mfa-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ key: it.key, scope: 'global', value: v, reason, version: it.value_version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
            <SaveDialog testid="require-mfa" title={t('registryCards.mfa_title')} open={open} onClose={() => setOpen(false)}
              busy={save.isPending} error={save.isError ? save.error : null}
              onSubmit={(reason) => save.mutate(
                { key: it.key, scope: 'global', value: v, reason, version: it.value_version },
                { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } },
              )}>
              <p className="text-sm text-mute">{t(v ? 'registryCards.mfa_confirm_on' : 'registryCards.mfa_confirm_off')}</p>
              <p className="text-sm text-mute">{t('registryCards.step_up_note')}</p>
            </SaveDialog>
          </>
        );
      }}
    </CardShell>
  );
}

/** notify_admins.cooldown_minutes: minutes between two "notify the System Admins" requests of one user (1 to 1440, default 60). */
export function NotifyAdminsCooldownCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('notify_admins.cooldown_minutes');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="notify-admins-cooldown" title={t('registryCards.cooldown_title')} note={t('registryCards.cooldown_note')} q={q} item={item}>
      {(it) => {
        const cur = typeof it.current_value === 'number' ? it.current_value : 60;
        const text = draft ?? String(cur);
        const n = Number(text);
        const valid = Number.isInteger(n) && n >= 1 && n <= 1440;
        const dirty = valid && n !== cur;
        return (
          <>
            <label className="block text-sm font-semibold">{t('registryCards.cooldown_label')}
              <input type="number" min={1} max={1440} step={1} className="input mt-1 w-32 font-normal" data-testid="notify-admins-cooldown-minutes"
                value={text} onChange={(e) => setDraft(e.target.value)} />
              <span className="block text-xs font-normal text-mute">{t('registryCards.cooldown_hint')}</span>
            </label>
            {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="notify-admins-cooldown-invalid">{t('registryCards.cooldown_invalid')}</p>}
            <button className="btn btn-accent" data-testid="notify-admins-cooldown-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ key: it.key, scope: 'global', value: n, reason, version: it.value_version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
            <SaveDialog testid="notify-admins-cooldown" title={t('registryCards.cooldown_title')} open={open} onClose={() => setOpen(false)}
              busy={save.isPending} error={save.isError ? save.error : null}
              onSubmit={(reason) => save.mutate(
                { key: it.key, scope: 'global', value: n, reason, version: it.value_version },
                { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } },
              )}>
              <p className="text-sm text-mute">{t('registryCards.cooldown_confirm', { n })}</p>
            </SaveDialog>
          </>
        );
      }}
    </CardShell>
  );
}

interface MasterOrderStatus { open: string; completed: string; completion_field: string | null }

/** imports.master_order_status_derived: the Order Status a Master import derives for a PR-PO row with none. */
export function MasterOrderStatusCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('imports.master_order_status_derived');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<MasterOrderStatus | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="master-order-status" title={t('registryCards.master_title')} note={t('registryCards.master_note')} q={q} item={item}>
      {(it) => {
        const cur = (it.current_value ?? it.default ?? { open: 'Active', completed: 'Completed', completion_field: null }) as MasterOrderStatus;
        const v = draft ?? cur;
        const valid = v.open.trim() !== '' && v.completed.trim() !== '';
        const dirty = valid && JSON.stringify(v) !== JSON.stringify(cur);
        const set = (patch: Partial<MasterOrderStatus>) => setDraft({ ...v, ...patch });
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-semibold">{t('registryCards.master_open')}
                <input className="input mt-1 font-normal" data-testid="master-order-status-open" value={v.open} maxLength={100}
                  onChange={(e) => set({ open: e.target.value })} />
                <span className="block text-xs font-normal text-mute">{t('registryCards.master_open_hint')}</span>
              </label>
              <label className="block text-sm font-semibold">{t('registryCards.master_completed')}
                <input className="input mt-1 font-normal" data-testid="master-order-status-completed" value={v.completed} maxLength={100}
                  onChange={(e) => set({ completed: e.target.value })} />
                <span className="block text-xs font-normal text-mute">{t('registryCards.master_completed_hint')}</span>
              </label>
              <label className="block text-sm font-semibold">{t('registryCards.master_field')}
                <input className="input mt-1 font-normal" data-testid="master-order-status-field" value={v.completion_field ?? ''} maxLength={100}
                  placeholder={t('registryCards.master_field_none')}
                  onChange={(e) => set({ completion_field: e.target.value.trim() === '' ? null : e.target.value })} />
                <span className="block text-xs font-normal text-mute">{t('registryCards.master_field_hint')}</span>
              </label>
            </div>
            {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="master-order-status-invalid">{t('registryCards.master_invalid')}</p>}
            <button className="btn btn-accent" data-testid="master-order-status-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ key: it.key, scope: 'global', value: { open: v.open.trim(), completed: v.completed.trim(), completion_field: v.completion_field }, reason, version: it.value_version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
            <SaveDialog testid="master-order-status" title={t('registryCards.master_title')} open={open} onClose={() => setOpen(false)}
              busy={save.isPending} error={save.isError ? save.error : null}
              onSubmit={(reason) => save.mutate(
                { key: it.key, scope: 'global', value: { open: v.open.trim(), completed: v.completed.trim(), completion_field: v.completion_field }, reason, version: it.value_version },
                { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } },
              )}>
              <p className="text-sm text-mute">{t('registryCards.master_confirm')}</p>
            </SaveDialog>
          </>
        );
      }}
    </CardShell>
  );
}

const DE_BOOLS = [
  'enabled', 'template_generation', 'import_enabled', 'master_import_enabled', 'export_enabled',
  'scheduled_exports_enabled', 'unattended_schedules', 'require_preview_before_apply', 'require_approval',
  'allow_rollback', 'mapping_wizard_enabled', 'cleanup_whitespace', 'cleanup_dates', 'cleanup_lists',
  'notify_on_done', 'notify_on_failure',
] as const;
const DE_INTS: { key: string; min: number; max: number }[] = [
  { key: 'rollback_window_hours', min: 1, max: 8760 },
  { key: 'mapping_min_score_percent', min: 50, max: 100 },
  { key: 'max_preview_rows', min: 1, max: 1000 },
  { key: 'max_schedules_per_user', min: 1, max: 500 },
  { key: 'schedule_min_interval_hours', min: 1, max: 720 },
  { key: 'audit_retention_days', min: 30, max: 3650 },
  { key: 'job_retention_days', min: 7, max: 3650 },
];
type DocumentEngineValue = Record<string, boolean | number>;

/**
 * document_engine (12703, declared in 99961): the complete switches of the Unified
 * Document & Template Engine, rendered from its settings-registry declaration and
 * written through the one settings engine door (decision 520 guardrail 2: no new
 * settings page, no per-key write door). Defaults keep every existing door on.
 */
export function DocumentEngineSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('document_engine');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<DocumentEngineValue | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="page-document-engine-settings" title={t('documentEngine.settings_title')} note={t('documentEngine.settings_note')} q={q} item={item}>
      {(it) => {
        const cur = { ...(it.default as DocumentEngineValue), ...((it.current_value ?? {}) as DocumentEngineValue) };
        const v: DocumentEngineValue = draft ?? cur;
        const bad = DE_INTS.some((i) => {
          const n = v[i.key] as number;
          return typeof n !== 'number' || !Number.isInteger(n) || n < i.min || n > i.max;
        });
        const set = (k: string, val: boolean | number) => setDraft({ ...v, [k]: val });
        const submit = (reason: string, done: (ok: boolean) => void) =>
          save.mutate({ key: it.key, scope: 'global', value: v, reason, version: it.value_version },
            { onSuccess: () => { toast(t('settings.audited')); setDraft(null); done(true); }, onError: () => done(false) });
        return (
          <>
            <div className="flex flex-wrap gap-4">
              {DE_BOOLS.map((k) => (
                <label key={k} className="block text-sm">
                  <span className="font-semibold">{t(`documentEngine.set_${k}`)}</span>
                  <input type="checkbox" className="mt-1 block" data-testid={`document-engine-set-${k}`}
                    checked={v[k] === true} onChange={(e) => set(k, e.target.checked)} />
                  <span className="block max-w-xs text-xs text-mute">{t(`documentEngine.set_${k}_hint`)}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-4">
              {DE_INTS.map((i) => (
                <label key={i.key} className="block text-sm">
                  <span className="font-semibold">{t(`documentEngine.set_${i.key}`)}</span>
                  <input type="number" dir="ltr" className="input mt-1 block w-32" min={i.min} max={i.max} step={1}
                    data-testid={`document-engine-set-${i.key}`}
                    value={Number.isFinite(v[i.key] as number) ? (v[i.key] as number) : ''}
                    onChange={(e) => set(i.key, e.target.value === '' ? Number.NaN : Number(e.target.value))} />
                  <span className="block max-w-xs text-xs text-mute">{t(`documentEngine.set_${i.key}_hint`, { min: i.min, max: i.max })}</span>
                </label>
              ))}
            </div>
            {bad && <p role="alert" className="text-xs text-lateInk" data-testid="document-engine-settings-invalid">{t('documentEngine.settings_invalid')}</p>}
            <div className="flex gap-2">
              <button type="button" className="btn btn-accent" data-testid="document-engine-settings-save"
                disabled={!draft || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
              <button type="button" className="btn" data-testid="document-engine-settings-discard"
                disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
            </div>
            <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
            <SaveDialog testid="document-engine-settings" title={t('documentEngine.settings_title')} open={open} onClose={() => setOpen(false)}
              busy={save.isPending} error={save.isError ? save.error : null}
              onSubmit={(reason) => submit(reason, (ok) => { if (ok) setOpen(false); })}>
              <p className="text-sm text-mute">{t('documentEngine.settings_note')}</p>
            </SaveDialog>
          </>
        );
      }}
    </CardShell>
  );
}

/**
 * Settings, Registers, grid power requests (contract 0.15.5002). Two switches, both off by default: let Procurement take grid power (GRID_POWER) requests and fill the PR number
 * and link of a GRID_POWER record from them, and hold the approval of a GRID_POWER record until every required request is approved.
 */
export function GridPowerParityScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useGridPowerParity(), set = useSetGridPowerParity();
  const [draft, setDraft] = useState<{ enabled: boolean; guard_approval: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-grid-power-parity"><QueryFallback queries={[q]} testid="grid-power-parity-loading" /></section>;
  const cur = draft ?? { enabled: q.data.enabled, guard_approval: q.data.guard_approval };
  return (
    <section className="card space-y-3 p-4" data-testid="page-grid-power-parity">
      <h2 className="font-bold">{t('gridPowerParity.title')}</h2>
      <p className="text-sm text-mute">{t('gridPowerParity.note')}</p>
      <p className="mono text-xs text-mute" data-testid="grid-power-parity-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="grid-power-parity-enabled" checked={cur.enabled} onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })} />{t('gridPowerParity.enabled')}
      </label>
      <p className="ps-6 text-xs text-mute">{t('gridPowerParity.enabled_hint')}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="grid-power-parity-guard" checked={cur.guard_approval} onChange={(e) => setDraft({ ...cur, guard_approval: e.target.checked })} />{t('gridPowerParity.guard')}
      </label>
      <p className="ps-6 text-xs text-mute">{t('gridPowerParity.guard_hint')}</p>
      <button className="btn btn-accent" data-testid="grid-power-parity-save" disabled={!draft} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data?.version ?? 0, body: { ...cur, reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="grid-power-parity-dialog" title={t('gridPowerParity.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { ...cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
