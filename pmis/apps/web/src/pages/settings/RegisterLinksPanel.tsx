import { useState } from 'react';
import { EmptyState, QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { checkRegisterLink, useRegisterLinkCatalogue, type RegisterLinkCheck, useSaveRegisterLinkCatalogue, type RegisterLinkEntry } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Switch } from '@/components/ui';

type Flag = 'enabled' | 'enforce' | 'same_site';
type Dlg = { k: 'flag'; i: number; flag: Flag } | { k: 'add' } | { k: 'edit'; i: number } | null;

// 4102: the picker labels and filters of a link (0410), edited here; the database checks them again.
const LABEL_RE = /^(@party|[a-z][a-z0-9_]{0,63}([>|][a-z][a-z0-9_]{0,63})*)$/;
const parseLabels = (s: string) => s.split(/[,;]/).map((x) => x.trim()).filter((x) => x !== '');
const parseFilter = (s: string): Record<string, string[]> | null => {
  const o: Record<string, string[]> = {};
  for (const line of s.split('\n')) {
    const row = line.trim();
    if (row === '') continue;
    const m = row.match(/^([a-z][a-z0-9_]{0,63})\s*=\s*(.+)$/);
    if (!m) return null;
    const vals = (m[2] ?? '').split(/[,;]/).map((x) => x.trim()).filter((x) => x !== '');
    if (vals.length === 0) return null;
    o[m[1]!] = vals;
  }
  return o;
};
const filterText = (f: Record<string, string[]> | null | undefined) => Object.entries(f ?? {}).map(([k, v]) => `${k} = ${v.join(', ')}`).join('\n');
const filterCount = (f: Record<string, string[]> | null | undefined) => Object.keys(f ?? {}).length;

/**
 * Settings > Register links: the one catalogue of the links between registers (migration 0713, on the D60 table register_links). A link is switched on or off and given its checks here; a new
 * link is added by choosing a text field of a register and the register it points to. The picker, the Related records panel and the check on save follow at once. Nothing is ever removed.
 */
export function RegisterLinksPanel() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useRegisterLinkCatalogue();
  const defs = useRegisterDefs();
  const save = useSaveRegisterLinkCatalogue();
  const [dlg, setDlg] = useState<Dlg>(null);
  const [err, setErr] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, RegisterLinkCheck>>({});
  const [add, setAdd] = useState({ from: '', field: '', to: '' });
  const [edit, setEdit] = useState({ labels: '', din: '', dnl: '' });
  const ar = i18n.language === 'ar';
  const links = q.data?.links ?? [];
  const regs = defs.data ?? [];
  const nameOf = (k: string) => { const d = regs.find((x) => x.register_key === k); return d ? (ar && d.name_ar) || d.name_en : k; };
  const textFields = regs.find((d) => d.register_key === add.from)?.fields.filter((f) => f.type === 'text') ?? [];
  const close = () => { setDlg(null); setErr(null); };
  const openEdit = (i: number) => { const l = links[i]!; setEdit({ labels: (l.label_fields ?? []).join(', '), din: filterText(l.data_in), dnl: filterText(l.data_not_like) }); setDlg({ k: 'edit', i }); };
  const editLabels = parseLabels(edit.labels);
  const editDin = parseFilter(edit.din);
  const editDnl = parseFilter(edit.dnl);
  const editOk = editLabels.length <= 8 && editLabels.every((x) => LABEL_RE.test(x)) && editDin !== null && editDnl !== null;
  const run = async (next: RegisterLinkEntry[], reason: string) => {
    setErr(null);
    try { await save.mutateAsync({ version: q.data?.version, links: next, reason }); toast(t('links.saved')); close(); } catch (e) { setErr(errText(e, t)); }
  };
  /** One pass over every link: the existing-data counts of each, shown in the Existing data column (read only; nothing is switched). */
  const checkAll = async () => {
    const res = await Promise.allSettled(links.map((l) => checkRegisterLink(l.from_register, l.field)));
    setChecks((c) => { const n = { ...c }; res.forEach((r, i) => { if (r.status === 'fulfilled') n[`${links[i]!.from_register}.${links[i]!.field}`] = r.value; }); return n; });
  };
  if (q.isError || !q.data) return <QueryFallback queries={[q]} testid="links-loading" />;
  return (
    <div className="card space-y-3 p-4" data-testid="register-links-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('links.title')}</h2>
        {q.data?.can_edit && links.length > 0 && <button type="button" className="btn ms-auto" data-testid="links-check-all" onClick={() => void checkAll()}>{t('links.data_check_all')}</button>}
        {q.data?.can_edit && <button type="button" className="btn" data-testid="links-add" onClick={() => { setAdd({ from: '', field: '', to: '' }); setDlg({ k: 'add' }); }}>{t('links.add')}</button>}
      </div>
      <p className="text-sm text-mute">{t('links.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr>{(['from', 'field', 'to', 'state', 'enabled', 'enforce', 'same_site', 'edit', 'data_check'] as const).map((h) => <th key={h} className="p-2 text-start text-mute">{t(`links.${h}`)}</th>)}</tr></thead>
          <tbody>
            {links.map((l, i) => (
              <tr key={`${l.from_register}.${l.field}`} className="border-t border-line" data-testid={`link-row-${l.from_register}-${l.field}`}>
                <td className="p-2">{nameOf(l.from_register)}</td>
                <td className="p-2"><code>{l.field}</code></td>
                <td className="p-2">{nameOf(l.to_register)}</td>
                <td className="p-2 text-mute">{l.target_state}{l.target_record_type ? ` / ${l.target_record_type}` : ''}</td>
                {(['enabled', 'enforce', 'same_site'] as const).map((f) => (
                  <td key={f} className="p-2">
                    <Switch data-testid={`link-${f}-${l.from_register}-${l.field}`} aria-label={`${t(`links.${f}`)} ${l.field}`} disabled={!q.data?.can_edit}
                      checked={l[f] === true} onChange={() => setDlg({ k: 'flag', i, flag: f })} />
                  </td>
                ))}
                <td className="p-2">
                  <div className="text-xs text-mute" data-testid={`link-filters-${l.from_register}-${l.field}`}>
                    {(l.label_fields ?? []).length > 0 && <div dir="ltr">{(l.label_fields ?? []).join(', ')}</div>}
                    {filterCount(l.data_in) > 0 && <div>{t('links.data_in')}: {filterCount(l.data_in)}</div>}
                    {filterCount(l.data_not_like) > 0 && <div>{t('links.data_not_like')}: {filterCount(l.data_not_like)}</div>}
                  </div>
                  {q.data?.can_edit && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`link-edit-${l.from_register}-${l.field}`} onClick={() => openEdit(i)}>{t('links.edit')}</button>}
                </td>
                <td className="p-2">
                  <button type="button" className="btn" data-testid={`link-check-${l.from_register}-${l.field}`}
                    onClick={() => { const id = `${l.from_register}.${l.field}`; void checkRegisterLink(l.from_register, l.field).then((r) => setChecks((c) => ({ ...c, [id]: r })), () => setChecks((c) => { const { [id]: _x, ...rest } = c; void _x; return rest; })); }}>{t('links.data_check_run')}</button>
                  {checks[`${l.from_register}.${l.field}`] && (() => { const c = checks[`${l.from_register}.${l.field}`]!; return (
                    <span className="ms-2 text-xs" data-testid={`link-check-result-${l.from_register}-${l.field}`}>{t('links.data_check_result', { rows: c.rows_with_value, orphan: c.orphan_rows, other: c.other_site_rows })}</span>); })()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!q.data && <QueryFallback queries={[q]} testid="links-loading" />}
      {q.data && !links.length && <EmptyState testid="links-empty" title={t('links.empty')} hint={t('links.empty_hint')} action={q.data.can_edit ? <button type="button" className="btn" data-testid="links-empty-add" onClick={() => { setAdd({ from: '', field: '', to: '' }); setDlg({ k: 'add' }); }}>{t('links.add')}</button> : undefined} />}
      <FormDialog inline open={dlg?.k === 'flag'} onClose={close} testid="link-flag-dialog" title={t('links.toggle_title')} error={err} busy={save.isPending}
        onSubmit={(reason) => {
          if (dlg?.k !== 'flag') return;
          const d = dlg;
          void run(links.map((l, i) => (i === d.i ? { ...l, [d.flag]: !(l[d.flag] === true) } : l)), reason);
        }} />
      <FormDialog inline open={dlg?.k === 'edit'} onClose={close} testid="link-edit-dialog" title={t('links.edit_title')} error={err} busy={save.isPending} disabled={!editOk}
        onSubmit={(reason) => {
          if (dlg?.k !== 'edit' || editDin === null || editDnl === null) return;
          const d = dlg;
          void run(links.map((l, i) => (i === d.i ? { ...l, label_fields: editLabels.length > 0 ? editLabels : null, data_in: Object.keys(editDin).length > 0 ? editDin : null, data_not_like: Object.keys(editDnl).length > 0 ? editDnl : null } : l)), reason);
        }}>
        <label className="text-sm font-semibold" htmlFor="link-labels">{t('links.labels')}</label>
        <input id="link-labels" className="input mono" dir="ltr" data-testid="link-labels" value={edit.labels} onChange={(e) => setEdit({ ...edit, labels: e.target.value })} aria-invalid={editLabels.length > 8 || !editLabels.every((x) => LABEL_RE.test(x))} />
        <p className="text-xs text-mute">{t('links.labels_hint')}</p>
        <label className="text-sm font-semibold" htmlFor="link-data-in">{t('links.data_in')}</label>
        <textarea id="link-data-in" className="input mono" dir="ltr" rows={3} data-testid="link-data-in" value={edit.din} onChange={(e) => setEdit({ ...edit, din: e.target.value })} aria-invalid={editDin === null} />
        <label className="text-sm font-semibold" htmlFor="link-data-not-like">{t('links.data_not_like')}</label>
        <textarea id="link-data-not-like" className="input mono" dir="ltr" rows={3} data-testid="link-data-not-like" value={edit.dnl} onChange={(e) => setEdit({ ...edit, dnl: e.target.value })} aria-invalid={editDnl === null} />
        <p className="text-xs text-mute">{t('links.filter_hint')}</p>
        {!editOk && <p className="text-xs text-lateInk" role="alert" data-testid="link-edit-invalid">{t('links.filter_invalid')}</p>}
      </FormDialog>
      <FormDialog inline open={dlg?.k === 'add'} onClose={close} testid="link-add-dialog" title={t('links.add_title')} error={err} busy={save.isPending} disabled={!add.from || !add.field || !add.to}
        onSubmit={(reason) => void run([...links, { from_register: add.from, field: add.field, to_register: add.to, enforce: false, same_site: false, enabled: true }], reason)}>
        <select className="input" data-testid="link-add-from" aria-label={t('links.from')} value={add.from} onChange={(e) => setAdd({ ...add, from: e.target.value, field: '' })}>
          <option value="">{t('links.choose')}</option>{regs.map((d) => <option key={d.register_key} value={d.register_key}>{nameOf(d.register_key)}</option>)}
        </select>
        <select className="input" data-testid="link-add-field" aria-label={t('links.field')} value={add.field} onChange={(e) => setAdd({ ...add, field: e.target.value })}>
          <option value="">{t('links.choose')}</option>{textFields.filter((f) => !links.some((l) => l.from_register === add.from && l.field === f.code)).map((f) => <option key={f.code} value={f.code}>{f.label_en} ({f.code})</option>)}
        </select>
        <select className="input" data-testid="link-add-to" aria-label={t('links.to')} value={add.to} onChange={(e) => setAdd({ ...add, to: e.target.value })}>
          <option value="">{t('links.choose')}</option>{regs.map((d) => <option key={d.register_key} value={d.register_key}>{nameOf(d.register_key)}</option>)}
        </select>
      </FormDialog>
    </div>
  );
}
