import { useState } from 'react';
import { EmptyState, QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { checkRegisterLink, useRegisterLinkCatalogue, type RegisterLinkCheck, useSaveRegisterLinkCatalogue, type RegisterLinkEntry } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Switch } from '@/components/ui';

type Flag = 'enabled' | 'enforce' | 'same_site';
type Dlg = { k: 'flag'; i: number; flag: Flag } | { k: 'labels'; i: number } | { k: 'add' } | null;

const parseLabels = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Settings > Register links: the one catalogue of the links between registers (migration 0713, on the D60 table register_links). A link is switched on or off and given its checks here; a new
 * link is added by choosing a text field of a register and the register it points to. Since 0.15.4332 (4332, links review gap 35) the same screen edits the label fields of the picker and the
 * record type of the target, so a register without code / name keys no longer shows blank labels. The picker, the Related records panel and the check on save follow at once. Nothing is ever removed.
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
  const [add, setAdd] = useState({ from: '', field: '', to: '', recordType: '', labels: '' });
  const [edit, setEdit] = useState({ recordType: '', labels: '' });
  const ar = i18n.language === 'ar';
  const links = q.data?.links ?? [];
  const regs = defs.data ?? [];
  const nameOf = (k: string) => { const d = regs.find((x) => x.register_key === k); return d ? (ar && d.name_ar) || d.name_en : k; };
  const typesOf = (k: string) => regs.find((x) => x.register_key === k)?.record_types ?? [];
  const textFields = regs.find((d) => d.register_key === add.from)?.fields.filter((f) => f.type === 'text') ?? [];
  const close = () => { setDlg(null); setErr(null); };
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
        {q.data?.can_edit && <button type="button" className="btn" data-testid="links-add" onClick={() => { setAdd({ from: '', field: '', to: '', recordType: '', labels: '' }); setDlg({ k: 'add' }); }}>{t('links.add')}</button>}
      </div>
      <p className="text-sm text-mute">{t('links.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr>{(['from', 'field', 'to', 'state', 'labels', 'enabled', 'enforce', 'same_site', 'data_check'] as const).map((h) => <th key={h} className="p-2 text-start text-mute">{t(`links.${h}`)}</th>)}{q.data?.can_edit && <th className="p-2" />}</tr></thead>
          <tbody>
            {links.map((l, i) => (
              <tr key={`${l.from_register}.${l.field}`} className="border-t border-line" data-testid={`link-row-${l.from_register}-${l.field}`}>
                <td className="p-2">{nameOf(l.from_register)}</td>
                <td className="p-2"><code>{l.field}</code></td>
                <td className="p-2">{nameOf(l.to_register)}</td>
                <td className="p-2 text-mute">{l.target_state}{l.target_record_type ? ` / ${l.target_record_type}` : ''}</td>
                <td className="p-2 text-mute"><code>{(l.label_fields ?? []).join(', ')}</code></td>
                {(['enabled', 'enforce', 'same_site'] as const).map((f) => (
                  <td key={f} className="p-2">
                    <Switch data-testid={`link-${f}-${l.from_register}-${l.field}`} aria-label={`${t(`links.${f}`)} ${l.field}`} disabled={!q.data?.can_edit}
                      checked={l[f] === true} onChange={() => setDlg({ k: 'flag', i, flag: f })} />
                  </td>
                ))}
                <td className="p-2">
                  <button type="button" className="btn" data-testid={`link-check-${l.from_register}-${l.field}`}
                    onClick={() => { const id = `${l.from_register}.${l.field}`; void checkRegisterLink(l.from_register, l.field).then((r) => setChecks((c) => ({ ...c, [id]: r })), () => setChecks((c) => { const { [id]: _x, ...rest } = c; void _x; return rest; })); }}>{t('links.data_check_run')}</button>
                  {checks[`${l.from_register}.${l.field}`] && (() => { const c = checks[`${l.from_register}.${l.field}`]!; return (
                    <span className="ms-2 text-xs" data-testid={`link-check-result-${l.from_register}-${l.field}`}>{t('links.data_check_result', { rows: c.rows_with_value, orphan: c.orphan_rows, other: c.other_site_rows })}</span>); })()}
                </td>
                {q.data?.can_edit && (
                  <td className="p-2">
                    <button type="button" className="btn" data-testid={`link-labels-${l.from_register}-${l.field}`}
                      onClick={() => { setEdit({ recordType: l.target_record_type ?? '', labels: (l.label_fields ?? []).join(', ') }); setDlg({ k: 'labels', i }); }}>{t('links.edit_labels')}</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!q.data && <QueryFallback queries={[q]} testid="links-loading" />}
      {q.data && !links.length && <EmptyState testid="links-empty" title={t('links.empty')} hint={t('links.empty_hint')} action={q.data.can_edit ? <button type="button" className="btn" data-testid="links-empty-add" onClick={() => { setAdd({ from: '', field: '', to: '', recordType: '', labels: '' }); setDlg({ k: 'add' }); }}>{t('links.add')}</button> : undefined} />}
      <FormDialog inline open={dlg?.k === 'flag'} onClose={close} testid="link-flag-dialog" title={t('links.toggle_title')} error={err} busy={save.isPending}
        onSubmit={(reason) => {
          if (dlg?.k !== 'flag') return;
          const d = dlg;
          void run(links.map((l, i) => (i === d.i ? { ...l, [d.flag]: !(l[d.flag] === true) } : l)), reason);
        }} />
      <FormDialog inline open={dlg?.k === 'labels'} onClose={close} testid="link-labels-dialog" title={t('links.labels_title')} error={err} busy={save.isPending} disabled={!parseLabels(edit.labels).length}
        onSubmit={(reason) => {
          if (dlg?.k !== 'labels') return;
          const d = dlg;
          void run(links.map((l, i) => (i === d.i ? { ...l, target_record_type: edit.recordType || null, label_fields: parseLabels(edit.labels) } : l)), reason);
        }}>
        <select className="input" data-testid="link-edit-record-type" aria-label={t('links.record_type')} value={edit.recordType} onChange={(e) => setEdit({ ...edit, recordType: e.target.value })}>
          <option value="">{t('links.any_type')}</option>{dlg?.k === 'labels' && typesOf(links[dlg.i]?.to_register ?? '').map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <input className="input" data-testid="link-edit-labels" aria-label={t('links.labels')} value={edit.labels} onChange={(e) => setEdit({ ...edit, labels: e.target.value })} placeholder="code, name" />
        <p className="text-xs text-mute">{t('links.labels_hint')}</p>
      </FormDialog>
      <FormDialog inline open={dlg?.k === 'add'} onClose={close} testid="link-add-dialog" title={t('links.add_title')} error={err} busy={save.isPending} disabled={!add.from || !add.field || !add.to}
        onSubmit={(reason) => void run([...links, {
          from_register: add.from, field: add.field, to_register: add.to, enforce: false, same_site: false, enabled: true,
          ...(add.recordType ? { target_record_type: add.recordType } : {}), ...(parseLabels(add.labels).length ? { label_fields: parseLabels(add.labels) } : {}),
        }], reason)}>
        <select className="input" data-testid="link-add-from" aria-label={t('links.from')} value={add.from} onChange={(e) => setAdd({ ...add, from: e.target.value, field: '' })}>
          <option value="">{t('links.choose')}</option>{regs.map((d) => <option key={d.register_key} value={d.register_key}>{nameOf(d.register_key)}</option>)}
        </select>
        <select className="input" data-testid="link-add-field" aria-label={t('links.field')} value={add.field} onChange={(e) => setAdd({ ...add, field: e.target.value })}>
          <option value="">{t('links.choose')}</option>{textFields.filter((f) => !links.some((l) => l.from_register === add.from && l.field === f.code)).map((f) => <option key={f.code} value={f.code}>{f.label_en} ({f.code})</option>)}
        </select>
        <select className="input" data-testid="link-add-to" aria-label={t('links.to')} value={add.to} onChange={(e) => setAdd({ ...add, to: e.target.value, recordType: '' })}>
          <option value="">{t('links.choose')}</option>{regs.map((d) => <option key={d.register_key} value={d.register_key}>{nameOf(d.register_key)}</option>)}
        </select>
        <select className="input" data-testid="link-add-record-type" aria-label={t('links.record_type')} value={add.recordType} onChange={(e) => setAdd({ ...add, recordType: e.target.value })}>
          <option value="">{t('links.any_type')}</option>{typesOf(add.to).map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <input className="input" data-testid="link-add-labels" aria-label={t('links.labels')} value={add.labels} onChange={(e) => setAdd({ ...add, labels: e.target.value })} placeholder="code, name" />
        <p className="text-xs text-mute">{t('links.labels_hint')}</p>
      </FormDialog>
    </div>
  );
}
