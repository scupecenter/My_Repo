import { QrCode } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQrLabelsSettings, useSaveQrLabelsSettings, type QrEntityType, type QrLabelSize, type QrLabelsView } from '@/api/qrLabels';
import { useSaveSettingValue, useSettingsRegistry, type SettingsRegistryItem } from '@/api/settingsRegistry';
import { errText, FormDialog } from '@/components/FormDialog';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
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

/** Shared draft controls of the bool/int registry cards (document_engine, contractors_portal). */
function boolIntControls(args: {
  v: Record<string, boolean | number>;
  ints: { key: string; min: number; max: number }[];
  setDraft: (next: Record<string, boolean | number> | null) => void;
  save: ReturnType<typeof useSaveSettingValue>;
  item: SettingsRegistryItem;
  onSaved: () => void;
}) {
  const bad = args.ints.some((i) => {
    const n = args.v[i.key] as number;
    return typeof n !== 'number' || !Number.isInteger(n) || n < i.min || n > i.max;
  });
  const set = (k: string, val: boolean | number) => args.setDraft({ ...args.v, [k]: val });
  const submit = (reason: string, done: (ok: boolean) => void) =>
    args.save.mutate({ key: args.item.key, scope: 'global', value: args.v, reason, version: args.item.value_version },
      { onSuccess: () => { args.onSaved(); args.setDraft(null); done(true); }, onError: () => done(false) });
  return { bad, set, submit };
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
        const { bad, set, submit } = boolIntControls({ v, ints: DE_INTS, setDraft, save, item: it, onSaved: () => toast(t('settings.audited')) });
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

const CP_BOOLS = [
  'enabled', 'tasks_enabled', 'date_proposals_enabled', 'documents_enabled', 'related_enabled',
  'offline_enabled', 'signed_links_enabled', 'notify_enabled', 'require_gps_for_photos',
  'ipc_enabled', 'rfi_enabled', 'submittal_enabled',
] as const;
const CP_INTS: { key: string; min: number; max: number }[] = [
  { key: 'signed_link_ttl_minutes', min: 1, max: 1440 },
  { key: 'max_tasks', min: 1, max: 2000 },
];
const CP_DEFAULTS: Record<string, boolean | number> = {
  enabled: false, tasks_enabled: false, date_proposals_enabled: false, documents_enabled: false,
  related_enabled: false, offline_enabled: false, signed_links_enabled: false, notify_enabled: false,
  require_gps_for_photos: false, ipc_enabled: false, rfi_enabled: false, submittal_enabled: false,
  signed_link_ttl_minutes: 15, max_tasks: 500,
};

/**
 * contractors_portal (12730): the complete switches of the contractors/vendors
 * portal workspace. Everything is OFF until a System Admin activates the
 * portal and each feature here; IPC/RFI/submittal stay off until their
 * registers exist (IPC is a separate later carrier).
 */
export function ContractorsPortalSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('contractors_portal');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<Record<string, boolean | number> | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="page-contractors-portal-settings" title={t('contractor_portal.settings_title')} note={t('contractor_portal.settings_note')} q={q} item={item}>
      {(it) => {
        const cur = { ...CP_DEFAULTS, ...((it.current_value ?? {}) as Record<string, boolean | number>) };
        const v: Record<string, boolean | number> = draft ?? cur;
        const { bad, set, submit } = boolIntControls({ v, ints: CP_INTS, setDraft, save, item: it, onSaved: () => toast(t('settings.audited')) });
        return (
          <>
            <div className="flex flex-wrap gap-4">
              {CP_BOOLS.map((k) => (
                <label key={k} className="block text-sm">
                  <span className="font-semibold">{t(`contractor_portal.set_${k}`)}</span>
                  <input type="checkbox" className="mt-1 block" data-testid={`contractors-portal-set-${k}`}
                    checked={v[k] === true} onChange={(e) => set(k, e.target.checked)} />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-4">
              {CP_INTS.map((i) => (
                <label key={i.key} className="block text-sm">
                  <span className="font-semibold">{t(`contractor_portal.set_${i.key}`)}</span>
                  <input type="number" dir="ltr" className="input mt-1 block w-32" min={i.min} max={i.max} step={1}
                    data-testid={`contractors-portal-set-${i.key}`}
                    value={Number.isFinite(v[i.key] as number) ? (v[i.key] as number) : ''}
                    onChange={(e) => set(i.key, e.target.value === '' ? Number.NaN : Number(e.target.value))} />
                </label>
              ))}
            </div>
            {bad && <p role="alert" className="text-xs text-lateInk" data-testid="contractors-portal-settings-invalid">{t('contractor_portal.settings_invalid')}</p>}
            <div className="flex gap-2">
              <button type="button" className="btn btn-accent" data-testid="contractors-portal-settings-save"
                disabled={!draft || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
              <button type="button" className="btn" data-testid="contractors-portal-settings-discard"
                disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
            </div>
            <UnsavedGuard scope="settings" dirty={!!draft && !bad} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
            <SaveDialog testid="contractors-portal-settings" title={t('contractor_portal.settings_title')} open={open} onClose={() => setOpen(false)}
              busy={save.isPending} error={save.isError ? save.error : null}
              onSubmit={(reason) => submit(reason, (ok) => { if (ok) setOpen(false); })}>
              <p className="text-sm text-mute">{t('contractor_portal.settings_note')}</p>
            </SaveDialog>
          </>
        );
      }}
    </CardShell>
  );
}

const QR_ENTITIES: QrEntityType[] = ['site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables'];
const QR_SIZES: QrLabelSize[] = ['small', 'medium', 'large', 'thermal_58', 'thermal_80'];

/**
 * Settings, Registers, QR labels (999685): the switch (off by default), the entity kinds,
 * the label size, the name on the label and the offline scan cache. Only a System Admin
 * changes it, with a reason and a step-up, and the change is audited. Price and sensitive
 * fields are never printed, whatever is chosen here.
 */
export function QrLabelsSettingsCard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useQrLabelsSettings();
  const save = useSaveQrLabelsSettings();
  const [draft, setDraft] = useState<QrLabelsView | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="qr-settings-loading" />;
  const cur = q.data;
  const v: QrLabelsView = draft ?? {
    enabled: cur.enabled, entities: cur.entities, label_size: cur.label_size,
    include_name: cur.include_name, allow_offline_scan_cache: cur.allow_offline_scan_cache,
  };
  const dirty = JSON.stringify(v) !== JSON.stringify({
    enabled: cur.enabled, entities: cur.entities, label_size: cur.label_size,
    include_name: cur.include_name, allow_offline_scan_cache: cur.allow_offline_scan_cache,
  });
  const set = (patch: Partial<QrLabelsView>) => setDraft({ ...v, ...patch });
  const toggleEntity = (e: QrEntityType, on: boolean) =>
    set({ entities: on ? [...v.entities, e] : v.entities.filter((x) => x !== e) });

  return (
    <section className="card space-y-4 p-4" data-testid="page-qr-labels-settings">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <div>
        <h2 className="flex items-center gap-2 font-bold"><QrCode size={16} aria-hidden />{t('qr.settings_title')}</h2>
        <p className="text-sm text-mute">{t('qr.settings_note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm" title={t('qr.enabled_hint')} aria-label={t('qr.enabled')}>
        <input type="checkbox" className="mt-1" data-testid="qr-enabled" checked={v.enabled} title={t('qr.enabled_hint')}
          onChange={(e) => set({ enabled: e.target.checked })} />
        <span>
          <span className="font-semibold">{t('qr.enabled')}</span>
          <span className="block text-xs text-mute">{t('qr.enabled_note')}</span>
        </span>
      </label>
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">{t('qr.entities')}</legend>
        {QR_ENTITIES.map((e) => (
          <label key={e} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`qr-entity-${e}`} checked={v.entities.includes(e)}
              onChange={(ev) => toggleEntity(e, ev.target.checked)} />
            {t(`qr.entity.${e}`)}
          </label>
        ))}
      </fieldset>
      <label className="block text-sm">
        <span className="font-semibold">{t('qr.label_size')}</span>
        <select className="input ms-2" data-testid="qr-label-size" value={v.label_size}
          onChange={(e) => set({ label_size: e.target.value as QrLabelSize })}>
          {QR_SIZES.map((s) => <option key={s} value={s}>{t(`qr.size.${s}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="qr-include-name" checked={v.include_name}
          onChange={(e) => set({ include_name: e.target.checked })} />
        {t('qr.include_name')}
      </label>
      <label className="flex items-center gap-2 text-sm" title={t('qr.offline_hint')}>
        <input type="checkbox" data-testid="qr-offline-cache" checked={v.allow_offline_scan_cache} title={t('qr.offline_hint')}
          onChange={(e) => set({ allow_offline_scan_cache: e.target.checked })} />
        {t('qr.allow_offline_scan_cache')}
      </label>
      <p className="text-xs text-mute" data-testid="qr-updated">
        {cur.updated_by && cur.updated_at
          ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') })
          : t('qr.never')}
      </p>
      <button className="btn btn-accent" data-testid="qr-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="qr-dialog" title={t('qr.settings_title')}
          busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...v, version: cur.version, reason }, {
            onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); },
          })}>
          <p className="text-sm text-mute" data-testid="qr-confirm">{t('qr.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings > Registers > Dimensions & custody (999723): the two om.* keys rendered by this one
 * schema-driven registry component (no new settings page). Both cards read the declared registry
 * row and write through the one write door with a reason and If-Match. Custody stays off until an
 * admin enables it here; enforce off is shadow mode (nothing narrows).
 */
const CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCodes(text: string): string[] | null {
  const codes = text.split(/[\s,]+/).map((c) => c.trim().toLowerCase()).filter(Boolean);
  if (codes.some((c) => !CODE.test(c))) return null;
  return [...new Set(codes)];
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** user_units: { user uuid: [unit codes] } — anything else is refused before it can reach the door. */
export function validUserUnits(v: Record<string, unknown>): boolean {
  return Object.entries(v).every(([user, units]) =>
    UUID.test(user) && Array.isArray(units) && units.every((u) => typeof u === 'string' && CODE.test(u.toLowerCase())));
}


interface DimensionsValue {
  owning_units: string[];
  work_types: string[];
  cost_classes: string[];
  register_defaults: Record<string, unknown>;
}

function dimensionsOf(item: SettingsRegistryItem): DimensionsValue {
  const v = (item.current_value ?? item.default ?? {}) as Partial<DimensionsValue>;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((c): c is string => typeof c === 'string') : []);
  return {
    owning_units: list(v.owning_units),
    work_types: list(v.work_types),
    cost_classes: list(v.cost_classes),
    register_defaults: parseJsonObject(JSON.stringify(v.register_defaults ?? {})) ?? {},
  };
}

function DimensionsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('om.register_dimensions');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<{ owning: string; work: string; cost: string; defaults: string } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="om-dimensions" title={t('omDimensions.title')} note={t('omDimensions.note')} q={q} item={item}>
      {(it) => {
        const cur = dimensionsOf(it);
        const d = draft ?? {
          owning: cur.owning_units.join(', '),
          work: cur.work_types.join(', '),
          cost: cur.cost_classes.join(', '),
          defaults: JSON.stringify(cur.register_defaults, null, 2),
        };
        const owning = parseCodes(d.owning);
        const work = parseCodes(d.work);
        const cost = parseCodes(d.cost);
        const defaults = parseJsonObject(d.defaults);
        const valid = owning !== null && work !== null && cost !== null && defaults !== null;
        const value: DimensionsValue | null = valid
          ? { owning_units: owning, work_types: work, cost_classes: cost, register_defaults: defaults }
          : null;
        const dirty = value !== null && JSON.stringify(value) !== JSON.stringify(cur);
        const edit = (patch: Partial<typeof d>) => setDraft({ ...d, ...patch });
        const submit = (reason: string, done: (ok: boolean) => void) => {
          if (!value) return;
          save.mutate(
            { key: it.key, scope: 'global', value, reason, version: it.value_version },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done(true); }, onError: () => done(false) },
          );
        };
        const field = (label: string, hint: string, testid: string, text: string, key: keyof typeof d) => (
          <label className="block text-sm font-semibold">{label}
            <input className="input mt-1 w-full font-mono font-normal" dir="ltr" data-testid={testid} value={text}
              onChange={(e) => edit({ [key]: e.target.value })} />
            <span className="block text-xs font-normal text-mute">{hint}</span>
          </label>
        );
        return (
          <>
            {field(t('omDimensions.owning_units'), t('omDimensions.owning_units_hint'), 'om-dimensions-owning-units', d.owning, 'owning')}
            {field(t('omDimensions.work_types'), t('omDimensions.work_types_hint'), 'om-dimensions-work-types', d.work, 'work')}
            {field(t('omDimensions.cost_classes'), t('omDimensions.cost_classes_hint'), 'om-dimensions-cost-classes', d.cost, 'cost')}
            <label className="block text-sm font-semibold">{t('omDimensions.register_defaults')}
              <textarea className="input mt-1 w-full font-mono font-normal" dir="ltr" rows={4} data-testid="om-dimensions-defaults"
                value={d.defaults} onChange={(e) => edit({ defaults: e.target.value })} />
              <span className="block text-xs font-normal text-mute">{t('omDimensions.register_defaults_hint')}</span>
            </label>
            {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="om-dimensions-invalid">{t('omDimensions.invalid')}</p>}
            <button type="button" className="btn btn-accent" data-testid="om-dimensions-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
              onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
            {open && (
              <FormDialog open onClose={() => setOpen(false)} testid="om-dimensions-dialog" title={t('omDimensions.title')}
                busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
                onSubmit={(reason) => submit(reason, () => undefined)}>
                <p className="text-sm text-mute">{t('omDimensions.confirm')}</p>
              </FormDialog>
            )}
          </>
        );
      }}
    </CardShell>
  );
}

interface CustodyValue {
  enabled: boolean;
  enforce: boolean;
  user_units: Record<string, unknown>;
}

function custodyOf(item: SettingsRegistryItem): CustodyValue {
  const v = (item.current_value ?? item.default ?? {}) as Partial<CustodyValue>;
  return {
    enabled: v.enabled === true,
    enforce: v.enforce !== false,
    user_units: parseJsonObject(JSON.stringify(v.user_units ?? {})) ?? {},
  };
}

function CustodyCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('om.custody_scope');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<{ enabled: boolean; enforce: boolean; userUnits: string } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="om-custody" title={t('omDimensions.custody_title')} note={t('omDimensions.custody_note')} q={q} item={item}>
      {(it) => {
        const cur = custodyOf(it);
        const d = draft ?? { enabled: cur.enabled, enforce: cur.enforce, userUnits: JSON.stringify(cur.user_units, null, 2) };
        const userUnits = parseJsonObject(d.userUnits);
        const valid = userUnits !== null && validUserUnits(userUnits);
        const value: CustodyValue | null = valid ? { enabled: d.enabled, enforce: d.enforce, user_units: userUnits } : null;
        const dirty = value !== null && JSON.stringify(value) !== JSON.stringify(cur);
        const submit = (reason: string, done: (ok: boolean) => void) => {
          if (!value) return;
          save.mutate(
            { key: it.key, scope: 'global', value, reason, version: it.value_version },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done(true); }, onError: () => done(false) },
          );
        };
        return (
          <>
            <SwitchRow label={t('omDimensions.custody_enabled')} checked={d.enabled} testid="om-custody-enabled"
              onChange={(on) => setDraft({ ...d, enabled: on })} />
            <SwitchRow label={t('omDimensions.custody_enforce')} checked={d.enforce} testid="om-custody-enforce"
              onChange={(on) => setDraft({ ...d, enforce: on })} />
            <p className="text-xs text-mute" data-testid="om-custody-mode">
              {t(!d.enabled ? 'omDimensions.custody_mode_off' : d.enforce ? 'omDimensions.custody_mode_enforced' : 'omDimensions.custody_mode_shadow')}
            </p>
            <label className="block text-sm font-semibold">{t('omDimensions.user_units')}
              <textarea className="input mt-1 w-full font-mono font-normal" dir="ltr" rows={4} data-testid="om-custody-user-units"
                value={d.userUnits} onChange={(e) => setDraft({ ...d, userUnits: e.target.value })} />
              <span className="block text-xs font-normal text-mute">{t('omDimensions.user_units_hint')}</span>
            </label>
            {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="om-custody-invalid">{t('omDimensions.user_units_invalid')}</p>}
            <button type="button" className="btn btn-accent" data-testid="om-custody-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
              onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
            {open && (
              <FormDialog open onClose={() => setOpen(false)} testid="om-custody-dialog" title={t('omDimensions.custody_title')}
                busy={save.isPending} danger={d.enabled && d.enforce}
                error={save.isError ? errText(save.error, t) : null}
                onSubmit={(reason) => submit(reason, () => undefined)}>
                <p className="text-sm text-mute">{t(d.enabled && d.enforce ? 'omDimensions.custody_confirm_enforced' : 'omDimensions.custody_confirm')}</p>
              </FormDialog>
            )}
          </>
        );
      }}
    </CardShell>
  );
}

export function OmRegisterDimensionsCard() {
  return (
    <div className="space-y-3" data-testid="page-om-dimensions">
      <DimensionsCard />
      <CustodyCard />
    </div>
  );
}
