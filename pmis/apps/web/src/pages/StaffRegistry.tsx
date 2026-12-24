import { Download, Pencil, Plus, Search, Upload, UserCheck, UserX } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadStaffTemplate, useBulkDeactivateStaff, useCreateStaff, useImportStaff, useSaveStaff, useSetStaffStatus, useStaffRegistry, type StaffImportResult, type StaffRow } from '@/api/settings';
import { ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

const REGIONS = ['Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All'] as const;
const TEAMS = ['cw', 'te', 'both', 'none'] as const;

/**
 * The staff registry as a whole (9102): search, filter and page the rows, add a person, edit a row. The doors decide
 * everything again server side: only a System Admin or an all-regions users.edit holder reads the list, the create and
 * the edit take the step-up and a reason, and the card visibility rules keep applying to everyone else. No field is
 * written here that people_save_staff would not take.
 */
export function StaffRegistry() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [team, setTeam] = useState('');
  const [region, setRegion] = useState('');
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState(0);
  const list = useStaffRegistry({ q: applied, team, region, status, cursor });
  const [addOpen, setAddOpen] = useState(false);
  const [edit, setEdit] = useState<StaffRow | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [statusRow, setStatusRow] = useState<StaffRow | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const search = (e: FormEvent) => { e.preventDefault(); setCursor(0); setApplied(q.trim()); };
  const pick = (set: (v: string) => void) => (e: { target: { value: string } }) => { setCursor(0); set(e.target.value); };

  if (!list.data) return <QueryFallback queries={[list]} testid="sreg-loading" />;
  const { items, page } = list.data;
  return (
    <div className="space-y-3" data-testid="page-staff-registry">
      <p className="text-sm text-mute">{t('sreg.note')} <a className="underline" href="/settings/security/staff" data-testid="sreg-visibility-link">{t('sreg.visibility_settings')}</a></p>
      <form onSubmit={search} className="flex flex-wrap items-center gap-2">
        <input className="input w-64" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('sreg.q_hint')} aria-label={t('sreg.q')} data-testid="sreg-q" />
        <button type="submit" className="btn" data-testid="sreg-search"><Search size={16} aria-hidden /> {t('sreg.search')}</button>
        <Select className="input w-auto" value={team} onChange={pick(setTeam)} aria-label={t('card.team')} data-testid="sreg-team">
          <option value="">{t('sreg.all_teams')}</option>
          {TEAMS.map((x) => <option key={x} value={x}>{t(`team.${x}`)}</option>)}
        </Select>
        <Select className="input w-auto" value={region} onChange={pick(setRegion)} aria-label={t('card.region')} data-testid="sreg-region">
          <option value="">{t('sreg.all_regions')}</option>
          {REGIONS.map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
        <Select className="input w-auto" value={status} onChange={pick(setStatus)} aria-label={t('sreg.status')} data-testid="sreg-status">
          <option value="">{t('sreg.all_statuses')}</option>
          <option value="active">{t('sreg.active')}</option>
          <option value="inactive">{t('sreg.inactive')}</option>
        </Select>
        <button type="button" className="btn ms-auto" onClick={() => setImportOpen(true)} data-testid="sreg-import"><Upload size={16} aria-hidden /> {t('sreg.import')}</button>
        <button type="button" className="btn" disabled={selected.length === 0} onClick={() => setBulkOpen(true)} data-testid="sreg-bulk">{t('sreg.bulk_deactivate', { count: selected.length })}</button>
        <button type="button" className="btn" onClick={() => setAddOpen(true)} data-testid="sreg-add"><Plus size={16} aria-hidden /> {t('sreg.add')}</button>
      </form>
      <p className="text-sm text-mute" data-testid="sreg-count">{t('sreg.count', { count: page.total ?? items.length })}</p>
      <div className="overflow-x-auto rounded border border-line">
        <table className="w-full text-sm" data-testid="sreg-table">
          <caption className="sr-only">{t('peopleAdmin.tab_registry')}</caption>
          <thead><tr className="border-b border-line bg-surface-2">
            <th className="px-2 py-1"><span className="sr-only">{t('sreg.select')}</span></th>
            <th className="px-2 py-1 text-start font-semibold">{t('sreg.col_id')}</th>
            <th className="px-2 py-1 text-start font-semibold">{t('sreg.col_name')}</th>
            <th className="px-2 py-1 text-start font-semibold">{t('card.position')}</th>
            <th className="px-2 py-1 text-start font-semibold">{t('card.team')}</th>
            <th className="px-2 py-1 text-start font-semibold">{t('card.region')}</th>
            <th className="px-2 py-1 text-start font-semibold">{t('sreg.status')}</th>
            <th className="px-2 py-1" aria-label={t('sreg.edit')} />
          </tr></thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.employee_id} className="border-b border-line last:border-0" data-testid={`sreg-row-${s.employee_id}`}>
                <td className="px-2 py-1"><input type="checkbox" checked={selected.includes(s.employee_id)} onChange={() => toggle(s.employee_id)} aria-label={`${t('sreg.select')} ${s.employee_id}`} data-testid={`sreg-select-${s.employee_id}`} /></td>
                <td className="mono px-2 py-1">{s.employee_id}</td>
                <td className="px-2 py-1" dir="auto">{ar ? s.name_ar : s.name_en}</td>
                <td className="px-2 py-1" dir="auto">{s.position}</td>
                <td className="px-2 py-1">{t(`team.${s.team}`)}</td>
                <td className="px-2 py-1">{s.region}</td>
                <td className="px-2 py-1">{s.status === 'active' ? t('sreg.active') : t('sreg.inactive')}</td>
                <td className="px-2 py-1 text-end">
                  <button type="button" className="btn px-2" aria-label={t('sreg.edit')} onClick={() => setEdit(s)} data-testid={`sreg-edit-${s.employee_id}`}><Pencil size={14} aria-hidden /></button>
                  <button type="button" className="btn ms-1 px-2" aria-label={s.status === 'active' ? t('sreg.deactivate') : t('sreg.reactivate')} onClick={() => setStatusRow(s)} data-testid={`sreg-status-${s.employee_id}`}>{s.status === 'active' ? <UserX size={14} aria-hidden /> : <UserCheck size={14} aria-hidden />}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {items.length === 0 && <p className="text-sm text-mute" data-testid="sreg-empty">{t('sreg.empty')}</p>}
      <div className="flex items-center gap-2">
        <button type="button" className="btn" disabled={cursor === 0} onClick={() => setCursor(Math.max(0, cursor - (page.limit ?? 50)))} data-testid="sreg-prev">{t('sreg.prev')}</button>
        <button type="button" className="btn" disabled={!page.next_cursor} onClick={() => setCursor(Number(page.next_cursor))} data-testid="sreg-next">{t('sreg.next')}</button>
      </div>
      <StaffForm open={addOpen} onClose={() => setAddOpen(false)} />
      {edit && <StaffForm open row={edit} onClose={() => setEdit(null)} onDone={() => toast(t('settings.audited'))} />}
      {statusRow && <StatusForm row={statusRow} onClose={() => setStatusRow(null)} />}
      {bulkOpen && <BulkForm ids={selected} onClose={() => setBulkOpen(false)} onDone={() => setSelected([])} />}
      {importOpen && <ImportForm onClose={() => setImportOpen(false)} />}
    </div>
  );
}

/** Add or edit one registry row; the same dialog, the edit pre-filled. The reason travels with every save (audited). */
function StaffForm({ open, onClose, row, onDone }: { open: boolean; onClose: () => void; row?: StaffRow; onDone?: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateStaff();
  const save = useSaveStaff();
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ employee_id: row?.employee_id ?? '', name_en: row?.name_en ?? '', name_ar: row?.name_ar ?? '', email: row?.email ?? '', phone: row?.phone ?? '', position: row?.position ?? '', team: row?.team ?? 'none', region: row?.region ?? 'Tripoli', main_role: row?.main_role ?? '', notes: row?.notes ?? '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const busy = create.isPending || save.isPending;
  const fail = (x: unknown) => setErr(x instanceof ApiError && x.code === 'duplicate' ? t('sreg.duplicate') : errText(x, t));
  const submit = (reason: string) => {
    setErr(null);
    if (row) {
      const patch: Record<string, unknown> = {};
      for (const k of ['name_en', 'name_ar', 'email', 'phone', 'position', 'team', 'region', 'main_role', 'notes'] as const) if (f[k] !== String(row[k] ?? '')) patch[k] = f[k] === '' && (k === 'main_role' || k === 'notes') ? null : f[k];
      if (!Object.keys(patch).length) { onClose(); return; }
      save.mutate({ employee_id: row.employee_id, patch, reason }, { onSuccess: () => { onDone?.(); onClose(); }, onError: fail });
    } else {
      create.mutate({ ...f, reason }, { onSuccess: () => { toast(t('sreg.created')); onClose(); }, onError: fail });
    }
  };
  const inp = (k: keyof typeof f, id: string, label: string, opts?: { dir?: string }) => (
    <label className="block text-sm font-semibold">{label}
      <input className="input mt-1 w-full" dir={opts?.dir} value={f[k]} onChange={set(k)} disabled={busy || (row !== undefined && k === 'employee_id')} data-testid={id} />
    </label>
  );
  return (
    <FormDialog open={open} onClose={onClose} title={row ? t('sreg.edit_title') : t('sreg.add_title')} testid={row ? 'sreg-edit-form' : 'sreg-add-form'} onSubmit={submit} busy={busy} error={err} errorTestid="sreg-form-error" wide>
      <div className="grid gap-3 sm:grid-cols-2">
        {inp('employee_id', 'sreg-f-id', t('sreg.col_id'))}
        {inp('position', 'sreg-f-position', t('card.position'), { dir: 'auto' })}
        {inp('name_en', 'sreg-f-name-en', t('sreg.name_en'), { dir: 'auto' })}
        {inp('name_ar', 'sreg-f-name-ar', t('sreg.name_ar'), { dir: 'auto' })}
        {inp('main_role', 'sreg-f-main-role', t('sreg.main_role'), { dir: 'auto' })}
        {inp('notes', 'sreg-f-notes', t('sreg.notes'), { dir: 'auto' })}
        {inp('email', 'sreg-f-email', t('card.email'))}
        {inp('phone', 'sreg-f-phone', t('card.phone'))}
        <label className="block text-sm font-semibold">{t('card.team')}
          <Select className="input mt-1 w-full" value={f.team} onChange={set('team')} disabled={busy} data-testid="sreg-f-team">{TEAMS.map((x) => <option key={x} value={x}>{t(`team.${x}`)}</option>)}</Select>
        </label>
        <label className="block text-sm font-semibold">{t('card.region')}
          <Select className="input mt-1 w-full" value={f.region} onChange={set('region')} disabled={busy} data-testid="sreg-f-region">{REGIONS.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
        </label>
      </div>
    </FormDialog>
  );
}

/** Deactivate or reactivate one row with its reason (9103). Deactivation also disables the linked account. */
function StatusForm({ row, onClose }: { row: StaffRow; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const setStatus = useSetStaffStatus();
  const [err, setErr] = useState<string | null>(null);
  const next = row.status === 'active' ? 'inactive' : 'active';
  return (
    <FormDialog open onClose={onClose} title={next === 'inactive' ? t('sreg.deactivate_title') : t('sreg.reactivate_title')} testid="sreg-status-form" busy={setStatus.isPending} error={err} errorTestid="sreg-status-error"
      onSubmit={(reason) => setStatus.mutate({ employee_id: row.employee_id, status: next, reason }, {
        onSuccess: () => { toast(t(next === 'inactive' ? 'sreg.deactivated' : 'sreg.reactivated')); onClose(); },
        onError: (x) => setErr(errText(x, t)),
      })}>
      <p className="text-sm text-mute">{t(next === 'inactive' ? 'sreg.deactivate_note' : 'sreg.reactivate_note')}</p>
    </FormDialog>
  );
}

/** Bulk deactivation of the selected rows with one reason (9103); the result counts are shown, failures listed. */
function BulkForm({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const bulk = useBulkDeactivateStaff();
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  return (
    <FormDialog open onClose={onClose} title={t('sreg.bulk_title')} testid="sreg-bulk-form" busy={bulk.isPending} error={err} errorTestid="sreg-bulk-error"
      onSubmit={(reason) => bulk.mutate({ employee_ids: ids, reason }, {
        onSuccess: (r) => {
          setResult(t('sreg.bulk_result', { done: r.summary.done, skipped: r.summary.skipped, failed: r.summary.failed })
            + (r.failed.length ? ` ${r.failed.map((f) => `${f.employee_id}: ${f.message}`).join('; ')}` : ''));
          toast(t('settings.audited')); onDone();
        },
        onError: (x) => setErr(errText(x, t)),
      })}>
      <p className="text-sm text-mute">{t('sreg.bulk_note', { count: ids.length })}</p>
      {result && <p className="text-sm" data-testid="sreg-bulk-result">{result}</p>}
    </FormDialog>
  );
}

/** TPL-STAFF import (9103): download the template, upload for a preview diff, then apply the valid rows. */
function ImportForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const imp = useImportStaff();
  const [err, setErr] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<StaffImportResult | null>(null);
  const fail = (x: unknown) => setErr(errText(x, t));
  return (
    <FormDialog open onClose={onClose} title={t('sreg.import_title')} testid="sreg-import-form" busy={imp.isPending} error={err} errorTestid="sreg-import-error" wide
      onSubmit={(reason) => {
        if (!file) { setErr(t('sreg.import_no_file')); return; }
        if (!preview) {
          imp.mutate({ file, mode: 'preview' }, { onSuccess: (r) => setPreview(r), onError: fail });
          return;
        }
        imp.mutate({ file, mode: 'apply', reason }, {
          onSuccess: (r) => { toast(t('sreg.import_done', { new: r.summary.new, changed: r.summary.changed, error: r.summary.error })); onClose(); },
          onError: fail,
        });
      }}>
      <div className="space-y-3">
        <p className="text-sm text-mute">{t('sreg.import_note')}</p>
        <button type="button" className="btn" onClick={() => void downloadStaffTemplate().catch(fail)} data-testid="sreg-import-template"><Download size={16} aria-hidden /> {t('sreg.import_template')}</button>
        <label className="block text-sm font-semibold">{t('sreg.import_file')}
          <input type="file" accept=".xlsx" className="input mt-1 w-full" data-testid="sreg-import-file"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} />
        </label>
        {preview && (
          <div data-testid="sreg-import-preview">
            <p className="text-sm">{t('sreg.import_summary', { new: preview.summary.new, changed: preview.summary.changed, unchanged: preview.summary.unchanged, error: preview.summary.error })}</p>
            <ul className="mt-1 max-h-48 overflow-y-auto text-sm">
              {preview.rows.map((r) => (
                <li key={r.row_no} data-testid={`sreg-import-row-${r.row_no}`}>
                  {r.row_no}: {r.employee_id} — {t(`sreg.import_${r.action}`)}
                  {r.errors.length > 0 && ` (${r.errors.map((e) => `${e.field}: ${e.message}`).join('; ')})`}
                </li>
              ))}
            </ul>
            <p className="text-sm text-mute">{t('sreg.import_apply_note')}</p>
          </div>
        )}
      </div>
    </FormDialog>
  );
}
