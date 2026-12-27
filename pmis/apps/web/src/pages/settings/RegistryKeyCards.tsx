import { Phone, QrCode } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useCallsConfig, useCallsSettings, useCallsDeliveries, useClearCallsConfig, useSetCallsConfig, useSetCallsSettings, useTestCallsConfig } from '@/api/calls';
import { useQrLabelsSettings, useSaveQrLabelsSettings, type QrEntityType, type QrLabelSize, type QrLabelsView } from '@/api/qrLabels';
import type { CallsFeatures } from '@/api/types';
import { useSaveSettingValue, useSettingsRegistry, type SettingsRegistryItem } from '@/api/settingsRegistry';
import { errText, FormDialog } from '@/components/FormDialog';
import { fmtDateTime } from '@/lib/time';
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
 * Settings > Connect > Calls (migration 8064, contract 0.15.8064), rendered by this
 * schema-driven component (decision 520 guardrail 2: no new settings page). OFF by
 * default: while off, no call can be started or joined. The module switch and the
 * per-surface options are declared in settings_registry (calls.features, 99954) and
 * written through the one settings engine door with a reason and a step-up, audited.
 * The call server configuration (url, API key, secret) is a typed activation door:
 * the secret is write-only, stored encrypted and never returned (has_secret marks it),
 * with a fingerprint-bound live connection test and complete delete (999569:
 * zero env/installer; the TURN address and its sealed secret are entered here too).
 */
export function CallsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useCallsSettings(), set = useSetCallsSettings();
  const cfg = useCallsConfig(), setCfg = useSetCallsConfig(), testCfg = useTestCallsConfig(), clearCfg = useClearCallsConfig();
  const deliveries = useCallsDeliveries();
  const [draft, setDraft] = useState<CallsFeatures | null>(null);
  const [open, setOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [turnUrl, setTurnUrl] = useState('');
  const [turnSecret, setTurnSecret] = useState('');
  const [clearTurnSecret, setClearTurnSecret] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Audio/video device test (99953): microphone level and camera preview on this device only; nothing is
  // sent anywhere, and every track stops when the panel closes or the page is left.
  const [devOpen, setDevOpen] = useState(false);
  const [devState, setDevState] = useState<{ mic: 'idle' | 'ok' | 'failed'; cam: 'idle' | 'ok' | 'failed' }>({ mic: 'idle', cam: 'idle' });
  const [micLevel, setMicLevel] = useState(0);
  const streamRef = useRef<MediaStreamTrack[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<{ ctx: AudioContext; timer: number } | null>(null);
  const stopDevices = () => {
    streamRef.current.forEach((track) => track.stop());
    streamRef.current = [];
    if (videoRef.current) videoRef.current.srcObject = null;
    if (audioRef.current) { window.clearInterval(audioRef.current.timer); void audioRef.current.ctx.close(); audioRef.current = null; }
    setMicLevel(0);
  };
  useEffect(() => () => {
    streamRef.current.forEach((track) => track.stop());
    if (audioRef.current) { window.clearInterval(audioRef.current.timer); void audioRef.current.ctx.close(); }
  }, []);
  const startDevices = async () => {
    stopDevices();
    setDevState({ mic: 'idle', cam: 'idle' });
    if (!navigator.mediaDevices?.getUserMedia) { setDevState({ mic: 'failed', cam: 'failed' }); return; }
    const tracks: MediaStreamTrack[] = [];
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      tracks.push(...audio.getAudioTracks());
      setDevState((d) => ({ ...d, mic: 'ok' }));
      const Ctx = window.AudioContext;
      try { if (Ctx) {
        const ctx = new Ctx();
        const analyser = ctx.createAnalyser();
        ctx.createMediaStreamSource(audio).connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const timer = window.setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (const x of buf) sum += (x - 128) * (x - 128);
          setMicLevel(Math.min(100, Math.round(Math.sqrt(sum / buf.length) * 4)));
        }, 200);
        audioRef.current = { ctx, timer };
      } } catch { /* the level meter is optional; the microphone itself already opened */ }
    } catch { setDevState((d) => ({ ...d, mic: 'failed' })); }
    try {
      const video = await navigator.mediaDevices.getUserMedia({ video: true });
      tracks.push(...video.getVideoTracks());
      setDevState((d) => ({ ...d, cam: 'ok' }));
      // Attaching the preview must never re-mark a working camera as failed (some
      // environments refuse srcObject/play while getUserMedia itself succeeded).
      try { if (videoRef.current) { videoRef.current.srcObject = video; void videoRef.current.play().catch(() => undefined); } } catch { /* preview only */ }
    } catch { setDevState((d) => ({ ...d, cam: 'failed' })); }
    streamRef.current = tracks;
  };
  if (!q.data || !cfg.data) return <QueryFallback queries={[q, cfg]} testid="callset-loading" />;
  const cur = q.data;
  const base: CallsFeatures = { enabled: cur.enabled, video: cur.video, direct: cur.direct, channels: cur.channels, meetings: cur.meetings, screen_share: cur.screen_share, recording: cur.recording };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<CallsFeatures>) => setDraft({ ...v, ...p });
  const toggle = (key: keyof CallsFeatures, testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  const openCfg = () => { setUrl(cfg.data?.url ?? ''); setApiKey(cfg.data?.api_key ?? ''); setSecret(''); setClearSecret(false); setTurnUrl(cfg.data?.turn_url ?? ''); setTurnSecret(''); setClearTurnSecret(false); setCfgOpen(true); };
  return (
    <section className="card space-y-4 p-4" data-testid="page-calls-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Phone size={16} aria-hidden />{t('callset.title')}</h2>
        <p className="text-sm text-mute">{t('callset.note')}</p>
      </div>
      {toggle('enabled', 'callset-enabled', 'callset.enabled', 'callset.enabled_note')}
      {toggle('video', 'callset-video', 'callset.video', 'callset.video_note')}
      {toggle('direct', 'callset-direct', 'callset.direct', 'callset.direct_note')}
      {toggle('channels', 'callset-channels', 'callset.channels', 'callset.channels_note')}
      {toggle('meetings', 'callset-meetings', 'callset.meetings', 'callset.meetings_note')}
      {toggle('screen_share', 'callset-screen-share', 'callset.screen_share', 'callset.screen_share_note')}
      {toggle('recording', 'callset-recording', 'callset.recording', 'callset.recording_note')}
      <div className="rounded-md bg-soft p-3" data-testid="callset-config">
        <h3 className="text-sm font-semibold">{t('callset.config')}</h3>
        <p className="mt-1 text-sm" data-testid="callset-config-state">
          {cfg.data.configured
            ? t('callset.config_set', { url: cfg.data.url, key: cfg.data.api_key })
            : t('callset.config_missing')}
          {cfg.data.has_secret && <span className="ms-1 text-xs text-mute">{t('callset.has_secret')}</span>}
        </p>
        <p className="mt-1 text-sm text-mute" data-testid="callset-turn-state">
          {t(cfg.data.turn_available ? 'callset.turn_ready' : 'callset.turn_missing')}
          <span className="block text-xs" data-testid="callset-turn-ports">{t('callset.turn_ports')}</span>
        </p>
        <p className="mt-1 text-sm" data-testid="callset-health">
          {t('callset.health')}: {t(`callset.health_${cfg.data.health.status}`)}
          {cfg.data.health.last_test_at && <span className="ms-1 text-xs text-mute">{fmtDateTime(cfg.data.health.last_test_at, i18n.language === 'ar' ? 'ar' : 'en')}</span>}
          {cfg.data.health.detail && <span className="block text-xs text-mute">{cfg.data.health.detail}</span>}
        </p>
        {!ro && (
          <span className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="callset-config-open" onClick={openCfg}>{t('callset.config_edit')}</button>
            <button type="button" className="btn" data-testid="callset-test-open" onClick={() => setTestOpen(true)}>{t('callset.test')}</button>
            <button type="button" className="btn" data-testid="callset-delete-open" onClick={() => setDeleteOpen(true)}>{t('callset.delete_config')}</button>
            <button type="button" className="btn" data-testid="callset-device-open" onClick={() => { setDevOpen(true); void startDevices(); }}>{t('callset.device_test')}</button>
          </span>
        )}
      </div>
      <div className="rounded-md bg-soft p-3" data-testid="callset-delivery">
        <h3 className="text-sm font-semibold">{t('callset.delivery')}</h3>
        <p className="mt-1 text-xs text-mute">{t('callset.delivery_note')}</p>
        {deliveries.data && (
          <>
            <p className="mt-1 text-sm" data-testid="callset-delivery-counts">
              {t('callset.delivery_counts', {
                pending: deliveries.data.counts.pending ?? 0, sent: deliveries.data.counts.sent ?? 0,
                retry: deliveries.data.counts.retry ?? 0, dead: deliveries.data.counts.dead_letter ?? 0,
                expired: deliveries.data.counts.expired ?? 0,
              })}
            </p>
            {deliveries.data.rows.length === 0
              ? <p className="mt-1 text-sm text-mute" data-testid="callset-delivery-empty">{t('callset.delivery_empty')}</p>
              : (
                <ul className="mt-1 space-y-1 text-xs" data-testid="callset-delivery-rows">
                  {deliveries.data.rows.slice(0, 10).map((r) => (
                    <li key={r.id}>{r.status} · {r.recipient?.display_name ?? r.payload.call_id} · ×{r.attempts}{r.last_error ? ` · ${r.last_error}` : ''}</li>
                  ))}
                </ul>
              )}
          </>
        )}
      </div>
      <p className="text-xs text-mute" data-testid="callset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="callset-readonly">{t('threads.readonly')}</p>
        : <button className="btn btn-accent" data-testid="callset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('callset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="callset-dialog" title={t('callset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('callset.note')}</p>
        </FormDialog>
      )}
      {cfgOpen && (
        <FormDialog open onClose={() => setCfgOpen(false)} testid="callset-config-dialog" title={t('callset.config')} busy={setCfg.isPending} error={setCfg.isError ? errText(setCfg.error, t) : null}
          onSubmit={(reason) => setCfg.mutate({
            version: cfg.data?.version, reason,
            url: url.trim() || undefined, api_key: apiKey.trim() || undefined,
            secret: secret || undefined, clear_secret: clearSecret || undefined,
            turn_url: turnUrl.trim(), turn_secret: turnSecret || undefined,
            clear_turn_secret: clearTurnSecret || undefined,
          }, { onSuccess: () => { toast(t('settings.audited')); setCfgOpen(false); } })}>
          <label className="block text-sm font-semibold">{t('callset.url')}
            <input className="input mt-1 font-normal" dir="ltr" data-testid="callset-url" maxLength={500} placeholder="wss://" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('callset.api_key')}
            <input className="input mt-1 font-normal" dir="ltr" data-testid="callset-apikey" maxLength={200} value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('callset.secret')}
            <input type="password" className="input mt-1 font-normal" dir="ltr" data-testid="callset-secret" maxLength={500} placeholder={cfg.data?.has_secret ? t('callset.secret_keep') : ''} value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
          {cfg.data?.has_secret && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="callset-clear-secret" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />{t('callset.clear_secret')}
            </label>
          )}
          <label className="block text-sm font-semibold">{t('callset.turn_url')}
            <input className="input mt-1 font-normal" dir="ltr" data-testid="callset-turn-url" maxLength={500} placeholder="turn:" value={turnUrl} onChange={(e) => setTurnUrl(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('callset.turn_secret')}
            <input type="password" className="input mt-1 font-normal" dir="ltr" data-testid="callset-turn-secret" maxLength={500} placeholder={cfg.data?.has_turn_secret ? t('callset.secret_keep') : ''} value={turnSecret} onChange={(e) => setTurnSecret(e.target.value)} /></label>
          {cfg.data?.has_turn_secret && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="callset-clear-turn-secret" checked={clearTurnSecret} onChange={(e) => setClearTurnSecret(e.target.checked)} />{t('callset.clear_turn_secret')}
            </label>
          )}
          <button type="button" className="btn" data-testid="callset-test-draft" disabled={testCfg.isPending}
            onClick={() => testCfg.mutate({ reason: 'Test the entered call server before saving', url: url.trim() || undefined, api_key: apiKey.trim() || undefined, secret: secret || undefined, turn_url: turnUrl.trim() || undefined, turn_secret: turnSecret || undefined },
              { onSuccess: (r) => toast(t(r.ok ? 'callset.test_ok' : 'callset.test_failed')) })}>{t('callset.test_draft')}</button>
        </FormDialog>
      )}
      {testOpen && (
        <FormDialog open onClose={() => setTestOpen(false)} testid="callset-test-dialog" title={t('callset.test')} busy={testCfg.isPending} error={testCfg.isError ? errText(testCfg.error, t) : null}
          onSubmit={(reason) => testCfg.mutate({ reason }, { onSuccess: (r) => { toast(t(r.ok ? 'callset.test_ok' : 'callset.test_failed')); setTestOpen(false); } })}>
          <p className="text-sm text-mute">{t('callset.health')}: {t(`callset.health_${cfg.data.health.status}`)}</p>
        </FormDialog>
      )}
      {devOpen && (
        <div className="rounded-md bg-soft p-3" data-testid="callset-device-panel">
          <h3 className="text-sm font-semibold">{t('callset.device_test')}</h3>
          <p className="mt-1 text-sm text-mute">{t('callset.device_note')}</p>
          <video ref={videoRef} data-testid="callset-device-video" className="mt-2 w-full max-w-sm rounded-md bg-black" muted playsInline />
          <p className="mt-2 text-sm" data-testid="callset-device-mic">{t(devState.mic === 'ok' ? 'callset.device_mic_ok' : devState.mic === 'failed' ? 'callset.device_mic_failed' : 'callset.device_waiting')}</p>
          <div className="mt-1 h-2 w-full max-w-sm rounded bg-soft" role="meter" aria-label={t('callset.device_level')} aria-valuenow={micLevel} aria-valuemin={0} aria-valuemax={100} data-testid="callset-device-mic-level">
            <div className="h-2 rounded bg-accent" style={{ width: `${micLevel}%` }} />
          </div>
          <p className="mt-2 text-sm" data-testid="callset-device-cam">{t(devState.cam === 'ok' ? 'callset.device_cam_ok' : devState.cam === 'failed' ? 'callset.device_cam_failed' : 'callset.device_waiting')}</p>
          <span className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="callset-device-restart" onClick={() => void startDevices()}>{t('callset.device_start')}</button>
            <button type="button" className="btn" data-testid="callset-device-stop" onClick={() => { stopDevices(); setDevOpen(false); setDevState({ mic: 'idle', cam: 'idle' }); }}>{t('callset.device_stop')}</button>
          </span>
        </div>
      )}
      {deleteOpen && (
        <FormDialog open onClose={() => setDeleteOpen(false)} testid="callset-delete-dialog" title={t('callset.delete_config')} busy={clearCfg.isPending} error={clearCfg.isError ? errText(clearCfg.error, t) : null}
          onSubmit={(reason) => clearCfg.mutate({ version: cfg.data?.version, reason }, { onSuccess: () => { toast(t('settings.audited')); setDeleteOpen(false); } })}>
          <p className="text-sm text-mute">{t('callset.delete_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
