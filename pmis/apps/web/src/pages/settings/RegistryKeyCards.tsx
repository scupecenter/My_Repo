import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry, type SettingsRegistryItem } from '@/api/settingsRegistry';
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
            <button type="button" className="btn btn-accent" data-testid="require-mfa-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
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
            <button type="button" className="btn btn-accent" data-testid="notify-admins-cooldown-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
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
            <button type="button" className="btn btn-accent" data-testid="master-order-status-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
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
