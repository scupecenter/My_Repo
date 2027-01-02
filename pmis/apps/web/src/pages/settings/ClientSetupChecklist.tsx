import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useChecklistItems, useCommercialChecklistSettings, useCreateChecklistItem, usePatchChecklistItem, useResetChecklist,
  useSetCommercialChecklistSettings, type ChecklistItem, type ChecklistStatus, type CommercialChecklistSettings,
} from '@/api/clientSetupOnboarding';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Table, TBody, Th, THead, Tr } from '@/components/ui/Table';
import { safeHref } from '@/lib/markdown';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

const P = 'client-setup-checklist';
const STATUSES: ChecklistStatus[] = ['pending', 'in_progress', 'done', 'blocked', 'not_applicable'];
/** Where each default step is done. Custom steps have no screen of their own. */
const STEP_LINKS: Record<string, string> = {
  installation: '/admin/settings/data/health',
  branding: '/admin/settings/identity',
  trial: '/admin/settings/client-setup/checklist',
  users: '/admin/settings/access',
  permissions: '/admin/settings/access',
  data_import: '/admin/settings/client-setup/import',
  documents: '/admin/settings/documents/types',
  training: '/admin/settings/data/training',
  go_live: '/admin/settings/data/start',
};

/** The settings card: the switch and every option of the commercial checklist, saved with a reason. */
function SettingsCard({ cur }: { cur: CommercialChecklistSettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetCommercialChecklistSettings();
  const [draft, setDraft] = useState(cur);
  const [open, setOpen] = useState(false);
  const strip = (s: CommercialChecklistSettings) => JSON.stringify({ ...s, version: 0, can_edit: true, updated_at: null, updated_by: null });
  useUnsavedGuard({ scope: 'settings', dirty: strip(draft) !== strip(cur), label: t('clientSetup.checklist_title') });
  const bool = (key: 'enabled' | 'require_owner' | 'require_evidence' | 'notify_overdue' | 'allow_custom_steps', label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={`${P}-${key}`} checked={draft[key]} disabled={!cur.can_edit}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid={`${P}-settings`}>
      <h3 className="font-bold">{t('clientSetup.settings')}</h3>
      <div className="flex flex-wrap gap-4">
        {bool('enabled', t('clientSetup.enabled'))}
        {bool('require_owner', t('clientSetup.require_owner'))}
        {bool('require_evidence', t('clientSetup.require_evidence'))}
        {bool('notify_overdue', t('clientSetup.notify_overdue'))}
        {bool('allow_custom_steps', t('clientSetup.allow_custom_steps'))}
        <label className="text-sm">
          <span className="font-semibold">{t('clientSetup.overdue_grace_days')}</span>
          <input type="number" className="input ms-2 w-24" data-testid={`${P}-overdue_grace_days`} min={0} max={365} value={draft.overdue_grace_days} disabled={!cur.can_edit}
            onChange={(e) => setDraft({ ...draft, overdue_grace_days: Number(e.target.value) })} />
        </label>
      </div>
      {cur.can_edit
        ? <button type="button" className="btn btn-accent" data-testid={`${P}-settings-save`} disabled={strip(draft) === strip(cur)} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid={`${P}-readonly`}>{t('clientSetup.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${P}-settings-dialog`} title={t('clientSetup.checklist_title')}
          busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate(
            { version: cur.version, reason, enabled: draft.enabled, require_owner: draft.require_owner, require_evidence: draft.require_evidence, notify_overdue: draft.notify_overdue, overdue_grace_days: draft.overdue_grace_days, allow_custom_steps: draft.allow_custom_steps },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } },
          )} />
      )}
    </section>
  );
}

/** One checklist step: status, owner, due date, evidence and notes, saved with a reason. */
function StepRow({ item }: { item: ChecklistItem }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const patch = usePatchChecklistItem();
  const [status, setStatus] = useState(item.status);
  const [ownerId, setOwnerId] = useState(item.owner_id ?? '');
  const [dueDate, setDueDate] = useState(item.due_date?.slice(0, 10) ?? '');
  const [evidence, setEvidence] = useState(item.evidence_link ?? '');
  const [notes, setNotes] = useState(item.notes ?? '');
  const [open, setOpen] = useState(false);
  const ar = i18n.language === 'ar';
  const title = ar ? (item.title_ar || item.title_en) : item.title_en;
  const description = ar ? (item.description_ar || item.description_en) : item.description_en;
  const dirty = status !== item.status || ownerId !== (item.owner_id ?? '') || dueDate !== (item.due_date?.slice(0, 10) ?? '')
    || evidence !== (item.evidence_link ?? '') || notes !== (item.notes ?? '');
  useUnsavedGuard({ scope: 'settings', dirty, label: title });
  const link = STEP_LINKS[item.step_key];
  return (
    <tr data-testid={`${P}-step-${item.step_key}`} className="border-t border-line align-top">
      <td className="p-2">
        <p className="font-semibold">{title}</p>
        {description && <p className="text-xs text-mute">{description}</p>}
        {item.completed_at && <p className="text-xs text-mute">{t('clientSetup.completed')}: {new Date(item.completed_at).toLocaleDateString()}{item.completed_by ? ` · ${item.completed_by.display_name}` : ''}</p>}
        {link && <Link className="btn mt-1 px-2 py-0.5 text-xs" to={link} data-testid={`${P}-open-${item.step_key}`}>{t('clientSetup.open_screen')}</Link>}
      </td>
      <td className="p-2">
        <Select className="input w-40 py-1" data-testid={`${P}-status-${item.step_key}`} value={status} aria-label={t('clientSetup.status')}
          onChange={(e) => setStatus(e.target.value as ChecklistStatus)}>
          {STATUSES.map((s) => <option key={s} value={s}>{t(`clientSetup.status_${s}`)}</option>)}
        </Select>
      </td>
      <td className="p-2">
        <input className="input w-44 py-1" data-testid={`${P}-owner-${item.step_key}`} value={ownerId} aria-label={t('clientSetup.owner_id')}
          placeholder={item.owner_name ?? t('clientSetup.owner_id')} onChange={(e) => setOwnerId(e.target.value)} />
        {item.owner_name && <p className="text-xs text-mute">{item.owner_name}</p>}
      </td>
      <td className="p-2">
        <input type="date" className="input w-40 py-1" data-testid={`${P}-due-${item.step_key}`} value={dueDate} aria-label={t('clientSetup.due_date')}
          onChange={(e) => setDueDate(e.target.value)} />
      </td>
      <td className="p-2">
        <input className="input w-48 py-1" data-testid={`${P}-evidence-${item.step_key}`} value={evidence} aria-label={t('clientSetup.evidence')}
          placeholder={t('clientSetup.evidence')} onChange={(e) => setEvidence(e.target.value)} />
        {item.evidence_link && safeHref(item.evidence_link) && <a className="block text-xs underline" href={item.evidence_link} target="_blank" rel="noreferrer">{t('clientSetup.evidence')}</a>}
      </td>
      <td className="p-2">
        <input className="input w-48 py-1" data-testid={`${P}-notes-${item.step_key}`} value={notes} aria-label={t('clientSetup.notes')}
          placeholder={t('clientSetup.notes')} onChange={(e) => setNotes(e.target.value)} />
      </td>
      <td className="p-2">
        <span className="chip" data-testid={`${P}-verify-${item.step_key}`}>{t(`clientSetup.verify_${item.verify.state}`)}</span>
        {item.verify.detail && <p className="text-xs text-mute">{item.verify.detail}</p>}
      </td>
      <td className="p-2">
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${P}-save-${item.step_key}`} disabled={!dirty} onClick={() => setOpen(true)}>{t('clientSetup.save_step')}</button>
        {open && (
          <FormDialog open onClose={() => setOpen(false)} testid={`${P}-step-dialog-${item.step_key}`} title={title}
            busy={patch.isPending} error={patch.isError ? errText(patch.error, t) : null}
            onSubmit={(reason) => patch.mutate(
              { id: item.id, version: item.version, reason, status, owner_id: ownerId.trim() || null, due_date: dueDate || null, evidence_link: evidence.trim() || null, notes: notes.trim() || null },
              { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } },
            )} />
        )}
      </td>
    </tr>
  );
}

/** Adding a custom step (when the settings allow it) and restoring the default steps. */
function AddStep({ allowCustom }: { allowCustom: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateChecklistItem();
  const reset = useResetChecklist();
  const [form, setForm] = useState({ step_key: '', title_en: '', title_ar: '', description_en: '', description_ar: '', sort_order: 100 });
  const [dialog, setDialog] = useState<'add' | 'reset' | null>(null);
  useUnsavedGuard({ scope: 'settings', dirty: Boolean(form.step_key || form.title_en || form.title_ar || form.description_en || form.description_ar), label: t('clientSetup.add_step') });
  const field = (key: keyof typeof form, label: string) => (
    <label className="text-sm">
      <span className="font-semibold">{label}</span>
      <input className="input ms-2 w-52" data-testid={`${P}-new-${key}`} value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: key === 'sort_order' ? Number(e.target.value) : e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid={`${P}-add`}>
      {allowCustom && (
        <>
          <h3 className="font-bold">{t('clientSetup.add_step')}</h3>
          <div className="flex flex-wrap gap-4">
            {field('step_key', t('clientSetup.step_key'))}
            {field('title_en', t('clientSetup.title_en'))}
            {field('title_ar', t('clientSetup.title_ar'))}
            {field('description_en', t('clientSetup.description_en'))}
            {field('description_ar', t('clientSetup.description_ar'))}
            {field('sort_order', t('clientSetup.sort_order'))}
          </div>
          <button type="button" className="btn btn-accent" data-testid={`${P}-add-save`}
            disabled={!form.step_key.trim() || !form.title_en.trim() || !form.title_ar.trim()} onClick={() => setDialog('add')}>
            {t('clientSetup.add_step')}
          </button>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn" data-testid={`${P}-reset`} onClick={() => setDialog('reset')}>{t('clientSetup.reset')}</button>
        <p className="text-xs text-mute">{t('clientSetup.reset_note')}</p>
      </div>
      {dialog && (
        <FormDialog open onClose={() => setDialog(null)} testid={`${P}-${dialog}-dialog`}
          title={t(dialog === 'add' ? 'clientSetup.add_step' : 'clientSetup.reset')}
          busy={create.isPending || reset.isPending}
          error={create.isError ? errText(create.error, t) : reset.isError ? errText(reset.error, t) : null}
          onSubmit={(reason) => {
            const done = { onSuccess: () => { toast(t('settings.audited')); setDialog(null); } };
            if (dialog === 'add') create.mutate({ ...form, step_key: form.step_key.trim(), description_en: form.description_en || null, description_ar: form.description_ar || null, reason }, done);
            else reset.mutate({ reason }, done);
          }}>
          {dialog === 'reset' && <p className="text-sm text-mute">{t('clientSetup.reset_note')}</p>}
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings, Client Setup > Commercial checklist (contract 0.15.10870, migration 10870): the sale-to-go-live steps
 * with owner, due date, evidence and notes; the system checks what it can and says so on each step. Off by
 * default; System Admin only.
 */
export function ClientSetupChecklist() {
  const { t } = useTranslation();
  const settings = useCommercialChecklistSettings();
  const items = useChecklistItems();
  if (!settings.data || !items.data) {
    return <section className="card p-4" data-testid={`${P}-page`}><QueryFallback queries={[settings, items]} testid={`${P}-loading`} /></section>;
  }
  const cur = settings.data;
  const { summary } = items.data;
  return (
    <div className="space-y-4" data-testid={`${P}-page`}>
      <section className="card space-y-2 p-4">
        <h2 className="font-bold">{t('clientSetup.checklist_title')}</h2>
        <p className="text-sm text-mute">{t('clientSetup.checklist_note')}</p>
        {!cur.enabled && <p className="text-sm font-semibold" data-testid={`${P}-disabled`}>{t('clientSetup.disabled_note')}</p>}
        <p className="text-sm font-semibold" data-testid={`${P}-progress`}>
          {t('clientSetup.progress', { done: summary.done, total: summary.total, percent: summary.percent })}
          {' · '}{t('clientSetup.blocked_count', { count: summary.blocked })}
          {' · '}{t('clientSetup.overdue_count', { count: summary.overdue })}
        </p>
        <div className="h-2 overflow-hidden rounded bg-line" aria-hidden="true">
          <div className="h-2 bg-brand" style={{ width: `${Math.min(100, Math.max(0, summary.percent))}%` }} />
        </div>
      </section>
      <SettingsCard key={`${cur.version}-${cur.updated_at ?? ''}`} cur={cur} />
      <section className="card overflow-x-auto p-4" data-testid={`${P}-steps`}>
        <Table className="w-full text-sm" caption={t('clientSetup.checklist_title')}>
          <THead><Tr className="text-mute">
            <Th className="p-2 text-start">{t('clientSetup.step')}</Th><Th className="p-2 text-start">{t('clientSetup.status')}</Th>
            <Th className="p-2 text-start">{t('clientSetup.owner')}</Th><Th className="p-2 text-start">{t('clientSetup.due_date')}</Th>
            <Th className="p-2 text-start">{t('clientSetup.evidence')}</Th><Th className="p-2 text-start">{t('clientSetup.notes')}</Th>
            <Th className="p-2 text-start">{t('clientSetup.verify')}</Th><Th className="p-2" />
          </Tr></THead>
          <TBody>
            {items.data.items.map((item) => <StepRow key={`${item.id}-${item.version}`} item={item} />)}
          </TBody>
        </Table>
      </section>
      <AddStep allowCustom={cur.allow_custom_steps} />
    </div>
  );
}
