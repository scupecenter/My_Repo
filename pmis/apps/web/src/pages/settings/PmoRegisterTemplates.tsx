import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CONTENT_LIBRARY_KINDS, CONTENT_LIBRARY_SEED, useContentLibrarySettings, usePmoRegisterTemplateOps,
  usePmoRegisterTemplates, useSaveContentLibrarySettings,
  type ContentLibraryKind, type ContentLibrarySettings, type PmoRegisterTemplate,
} from '@/api/pmoRegisterTemplates';
import { useRegisterColumns } from '@/api/registerColumns';
import { useRegisterDefs } from '@/api/registers';
import type { RegisterColumn } from '@/api/types';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const PMO_TYPES = ['supportive', 'controlling', 'directive', 'strategic'] as const;
/** The field types a template row can carry as plain values (a file, a child list or a warehouse item cannot). */
const EDITABLE = ['text', 'number', 'currency', 'percentage', 'date', 'datetime', 'list', 'multi_list', 'yes_no', 'user', 'email', 'phone', 'link'];
type RowForm = Record<string, string>;
type TemplateField = RegisterColumn & { options?: { value: string; label_en: string; label_ar?: string | null }[] };

/**
 * C3-8 (0.15.10423): the admin manages the PMO register templates — the shipped defaults and custom ones.
 * The default of a register is the organisation setting for that register (one per register). A shipped
 * template can be edited but never hidden; the default cannot be hidden until another default is picked.
 */
export function PmoRegisterTemplates() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const defs = useRegisterDefs();
  const [key, setKey] = useState('risks');
  const def = defs.data?.find((d) => d.register_key === key);
  const cols = useRegisterColumns(key);
  const tpls = usePmoRegisterTemplates(key);
  const ops = usePmoRegisterTemplateOps(key);
  const [edit, setEdit] = useState<null | { tpl: PmoRegisterTemplate | null }>(null);
  const [confirm, setConfirm] = useState<null | { action: 'default' | 'archive'; tpl: PmoRegisterTemplate }>(null);
  const fields = useMemo<TemplateField[]>(() => (cols.data?.fields ?? []).filter((f) => !f.derived && EDITABLE.includes(f.type)).map((f) => ({ ...f, options: def?.fields.find((x) => x.code === f.code)?.options })), [cols.data, def]);
  if (tpls.isError || cols.isError) return <QueryFallback queries={[tpls.isError ? tpls : cols]} />;
  return (
    <section className="space-y-3" data-testid="page-pmo-templates">
      <h1 className="text-lg font-bold">{t('pmoTemplates.title')}</h1>
      <p className="text-sm text-mute">{t('pmoTemplates.admin_note')}</p>
      <label className="flex items-center gap-2 text-sm">{t('regcols.register')}
        <select className="input w-auto" data-testid="pmo-templates-register" value={key} onChange={(e) => { setKey(e.target.value); setEdit(null); }}>
          {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{(i18n.language === 'ar' && d.name_ar) || d.name_en}</option>)}
        </select>
      </label>
      {tpls.data && <p className="text-sm text-mute" data-testid="pmo-templates-type">{t('pmoTemplates.current_type', { type: tpls.data.current_pmo_type })}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="pmo-templates-add" disabled={!def || cols.isLoading} onClick={() => setEdit({ tpl: null })}>{t('pmoTemplates.add')}</button>
      </div>
      {tpls.isLoading || cols.isLoading ? <p className="text-sm text-mute">{t('common.loading')}</p> : (
        <Table className="w-full text-sm" data-testid="pmo-templates-table">
          <THead><Tr className="border-b border-line text-start">
            <Th className="p-2 text-start">{t('pmoTemplates.name')}</Th>
            <Th className="p-2 text-start">{t('pmoTemplates.rows')}</Th>
            <Th className="p-2 text-start">{t('pmoTemplates.types')}</Th>
            <Th className="p-2 text-start">{t('common.actions')}</Th>
          </Tr></THead>
          <TBody>
            {(tpls.data?.items ?? []).map((x) => (
              <Tr key={x.id} className="border-t border-line" data-testid={`pmo-template-row-${x.id}`}>
                <Td className="p-2">
                  <span className="font-semibold">{x.name_en}</span>
                  {x.is_default && <span className="chip ms-2" data-testid={`pmo-template-default-${x.id}`}>{t('pmoTemplates.is_default')}</span>}
                  {x.is_system && <span className="chip ms-2">{t('pmoTemplates.is_system')}</span>}
                </Td>
                <Td className="p-2">{x.rows.length}</Td>
                <Td className="p-2">{x.pmo_types.length === 0 ? t('pmoTemplates.all_types') : x.pmo_types.map((y) => t(`pmoTemplates.type_${y}`)).join(', ')}</Td>
                <Td className="p-2">
                  <span className="flex flex-wrap gap-2">
                    <button type="button" className="btn btn-ghost p-1" data-testid={`pmo-template-edit-${x.id}`} disabled={!def || cols.isLoading} onClick={() => setEdit({ tpl: x })}>{t('common.edit')}</button>
                    {!x.is_default && <button type="button" className="btn btn-ghost p-1" data-testid={`pmo-template-default-btn-${x.id}`} onClick={() => setConfirm({ action: 'default', tpl: x })}>{t('pmoTemplates.set_default')}</button>}
                    {!x.is_system && !x.is_default && <button type="button" className="btn btn-ghost p-1" data-testid={`pmo-template-archive-${x.id}`} onClick={() => setConfirm({ action: 'archive', tpl: x })}>{t('common.hide')}</button>}
                  </span>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      {edit && def && <TemplateForm key={edit.tpl?.id ?? `new-${key}`} tpl={edit.tpl} registerKey={key} recordTypes={def.record_types ?? []} fields={fields} onClose={() => setEdit(null)} />}
      <ContentLibrarySettingsSection />
      {confirm && (
        <FormDialog open testid="pmo-template-confirm" title={t(confirm.action === 'default' ? 'pmoTemplates.set_default_title' : 'pmoTemplates.archive_title', { name: confirm.tpl.name_en })}
          onClose={() => setConfirm(null)}
          onSubmit={async (reason) => {
            try {
              if (confirm.action === 'default') await ops.setDefault.mutateAsync({ id: confirm.tpl.id, reason });
              else await ops.archive.mutateAsync({ id: confirm.tpl.id, reason });
              toast(t('common.saved'));
              setConfirm(null);
            } catch (e) { toast(errText(e, t), 'err'); }
          }}>
          <p className="text-sm">{t(confirm.action === 'default' ? 'pmoTemplates.set_default_note' : 'pmoTemplates.archive_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}

function TemplateForm({ tpl, registerKey, recordTypes, fields, onClose }: { tpl: PmoRegisterTemplate | null; registerKey: string; recordTypes: string[]; fields: TemplateField[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ops = usePmoRegisterTemplateOps(registerKey);
  const toForm = (r: Record<string, unknown>): RowForm => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]));
  const [nameEn, setNameEn] = useState(tpl?.name_en ?? '');
  const [nameAr, setNameAr] = useState(tpl?.name_ar ?? '');
  const [recordType, setRecordType] = useState(tpl?.record_type ?? '');
  const [types, setTypes] = useState<string[]>(tpl?.pmo_types ?? []);
  const [rows, setRows] = useState<RowForm[]>(tpl ? tpl.rows.map((r) => toForm(r as Record<string, unknown>)) : [{}]);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [initial] = useState(() => JSON.stringify({ nameEn: tpl?.name_en ?? '', nameAr: tpl?.name_ar ?? '', recordType: tpl?.record_type ?? '', types: tpl?.pmo_types ?? [], rows: tpl ? tpl.rows.map((r) => toForm(r as Record<string, unknown>)) : [{}], reason: '' }));
  const dirty = JSON.stringify({ nameEn, nameAr, recordType, types, rows, reason }) !== initial;
  const label = (f: TemplateField) => (i18n.language === 'ar' && f.label_ar ? f.label_ar : f.label_en);
  const flip = (y: string) => setTypes((xs) => (xs.includes(y) ? xs.filter((z) => z !== y) : [...xs, y]));
  const setCell = (i: number, code: string, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [code]: v } : r)));
  const buildRows = (): Record<string, string | number | boolean | string[] | null>[] => rows.map((r) => {
    const out: Record<string, string | number | boolean | string[] | null> = {};
    for (const f of fields) {
      const v = (r[f.code] ?? '').trim();
      if (!v) continue;
      if (f.type === 'number' || f.type === 'currency' || f.type === 'percentage') { const n = Number(v); out[f.code] = Number.isFinite(n) ? n : v; }
      else if (f.type === 'multi_list') out[f.code] = v.split(',').map((x) => x.trim()).filter(Boolean);
      else if (f.type === 'yes_no') out[f.code] = v === 'true';
      else out[f.code] = v;
    }
    return out;
  });
  const ready = !!nameEn.trim() && rows.length >= 1 && rows.length <= 20 && rows.every((r) => Object.values(r).some((v) => v.trim())) && reason.trim().length >= 3;
  const save = async () => {
    setErr(null);
    const body = { name_en: nameEn.trim(), ...(nameAr.trim() ? { name_ar: nameAr.trim() } : {}), record_type: recordType || null, pmo_types: types as (typeof PMO_TYPES)[number][], rows: buildRows(), reason: reason.trim() };
    try {
      if (tpl) await ops.update.mutateAsync({ id: tpl.id, version: tpl.version, body });
      else await ops.save.mutateAsync({ register_key: registerKey, ...body });
      toast(t('common.saved'));
      onClose();
    } catch (e) { setErr(errText(e, t)); }
  };
  return (
    <section className="card space-y-3 p-3" data-testid="pmo-template-form">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('pmoTemplates.title')} />
      <h2 className="text-sm font-bold">{tpl ? t('pmoTemplates.edit_title', { name: tpl.name_en }) : t('pmoTemplates.add_title')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">{t('pmoTemplates.name_en')}<input className="input mt-1 w-full" data-testid="pmo-template-name-en" value={nameEn} maxLength={60} onChange={(e) => setNameEn(e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('pmoTemplates.name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="pmo-template-name-ar" value={nameAr} maxLength={60} onChange={(e) => setNameAr(e.target.value)} /></label>
      </div>
      {recordTypes.length > 0 && (
        <label className="text-sm font-semibold">{t('pmoTemplates.record_type')}
          <select className="input mt-1 w-auto" data-testid="pmo-template-record-type" value={recordType} onChange={(e) => setRecordType(e.target.value)}>
            <option value="">—</option>
            {recordTypes.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
      )}
      <fieldset className="rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('pmoTemplates.types')}</legend>
        <p className="mb-2 text-xs text-mute">{t('pmoTemplates.types_note')}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {PMO_TYPES.map((y) => <label key={y} className="flex items-center gap-1"><input type="checkbox" data-testid={`pmo-template-type-${y}`} checked={types.includes(y)} onChange={() => flip(y)} />{t(`pmoTemplates.type_${y}`)}</label>)}
        </div>
      </fieldset>
      {rows.map((r, i) => (
        <fieldset key={i} className="space-y-2 rounded border border-line p-3" data-testid={`pmo-template-form-row-${i}`}>
          <legend className="px-1 text-sm font-semibold">{t('pmoTemplates.row_n', { n: i + 1 })}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {fields.map((f) => (
              <label key={f.code} className="text-sm">{label(f)}
                {f.type === 'list' && f.options?.length ? (
                  <select className="input mt-1 w-full" data-testid={`pmo-template-cell-${i}-${f.code}`} value={r[f.code] ?? ''} onChange={(e) => setCell(i, f.code, e.target.value)}>
                    <option value="">—</option>
                    {f.options.map((o) => <option key={o.value} value={o.value}>{(i18n.language === 'ar' && o.label_ar) || o.label_en}</option>)}
                  </select>
                ) : f.type === 'yes_no' ? (
                  <select className="input mt-1 w-full" data-testid={`pmo-template-cell-${i}-${f.code}`} value={r[f.code] ?? ''} onChange={(e) => setCell(i, f.code, e.target.value)}>
                    <option value="">—</option><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option>
                  </select>
                ) : (
                  <input className="input mt-1 w-full" type={f.type === 'number' || f.type === 'currency' || f.type === 'percentage' ? 'number' : f.type === 'date' || f.type === 'datetime' ? 'date' : 'text'} data-testid={`pmo-template-cell-${i}-${f.code}`} value={r[f.code] ?? ''} onChange={(e) => setCell(i, f.code, e.target.value)} />
                )}
              </label>
            ))}
          </div>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmo-template-row-remove-${i}`} disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>{t('pmoTemplates.remove_row')}</button>
        </fieldset>
      ))}
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="pmo-template-row-add" disabled={rows.length >= 20} onClick={() => setRows((rs) => [...rs, {}])}>{t('pmoTemplates.add_row')}</button>
      </div>
      <label className="text-sm font-semibold">{t('common.reason')}<textarea className="input mt-1 min-h-16 w-full" data-testid="pmo-template-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {err && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-template-form-error">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="pmo-template-form-save" disabled={!ready || ops.save.isPending || ops.update.isPending} onClick={() => void save()}>{t('common.save')}</button>
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </section>
  );
}

/**
 * Content library (migration 9928): ready AI prompts, letters, minutes and reports, and the common-mistakes
 * guide. Off by default; the admin only chooses which kinds are on, activates and adds data.
 */
function ContentLibrarySettingsSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useContentLibrarySettings(), save = useSaveContentLibrarySettings();
  const [f, setF] = useState<ContentLibrarySettings | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="content-library-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const v = f ?? { ...CONTENT_LIBRARY_SEED, ...q.data.settings };
  const flipKind = (kind: ContentLibraryKind) =>
    setF({ ...v, kinds: v.kinds.includes(kind) ? v.kinds.filter((k) => k !== kind) : [...v.kinds, kind] });
  return (
    <section className="card space-y-3 p-4" data-testid="content-library-settings">
      <UnsavedGuard scope="settings" dirty={!!f} label={t('pmoTemplates.content_title')} />
      <div><h2 className="font-bold">{t('pmoTemplates.content_title')}</h2><p className="text-sm text-mute">{t('pmoTemplates.content_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="content-library-enabled" checked={v.enabled}
          onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('pmoTemplates.content_enabled')}</label>
      <fieldset className="rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('pmoTemplates.content_kinds')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {CONTENT_LIBRARY_KINDS.map((kind) => (
            <label key={kind} className="flex items-center gap-1">
              <input type="checkbox" data-testid={`content-library-kind-${kind}`} checked={v.kinds.includes(kind)} onChange={() => flipKind(kind)} />
              {t(`pmoTemplates.content_kind_${kind}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="content-library-allow-custom" checked={v.allow_custom}
          onChange={(e) => setF({ ...v, allow_custom: e.target.checked })} />{t('pmoTemplates.content_allow_custom')}</label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="content-library-notify-admins" checked={v.notify_admins}
          onChange={(e) => setF({ ...v, notify_admins: e.target.checked })} />{t('pmoTemplates.content_notify_admins')}</label>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="content-library-save" disabled={!f || v.kinds.length === 0}
          onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="content-library-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="content-library-dialog" title={t('pmoTemplates.content_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ settings: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
