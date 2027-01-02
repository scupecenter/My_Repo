import { AlertTriangle, ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, History, Pencil, Plus, TextCursorInput, Trash2, Undo2 } from 'lucide-react';
import { InlineCell } from '@/components/InlineCell';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useColumnImpact, useDeleteColumn, useColumnRemoval, useDeleteSection, useHideColumn, useRegisterColumns, useRenameRegister, useReorderColumns, useSaveSection, useSetColumnDefault, useSetColumnPrefill, useSetColumnWarnDuplicates, useUpdateColumn } from '@/api/registerColumns';
import { useRegisterDefs } from '@/api/registers';
import type { RegisterColumn, RegisterColumnPatch, RegisterColumnType, RegisterSection } from '@/api/types';
import { FieldInput, showValue } from '@/components/RegisterFields';
import { ColumnDialog, type Place } from '@/components/ColumnDialog';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { useStructureProposals } from '@/api/structureProposals';
import { ItemColumns } from './ItemColumns';
import { StructureChangesTab } from './StructureByTemplate';
import { RegisterStatePanel } from './RegisterStatePanel';
import { LinkFills } from './LinkFills';
import { RegisterLinksPanel } from './RegisterLinksPanel';
import { RegisterRulesPanel } from './RegisterRulesPanel';
import { TaskSourceRules } from './TaskSourceRules';
import { isStreamKey, STREAM_MENUS, STREAM_PREFIX, StreamColumns, type StreamMenu } from './StreamColumns';

type Dlg =
  | { k: 'add'; place?: Place } | { k: 'edit'; c: RegisterColumn } | { k: 'delete'; c: RegisterColumn } | { k: 'react'; c: RegisterColumn }
  | { k: 'section'; s?: RegisterSection } | { k: 'section-del'; s: RegisterSection } | { k: 'rename' } | { k: 'default'; c: RegisterColumn } | { k: 'prefill'; c: RegisterColumn } | { k: 'dupwarn'; c: RegisterColumn }
  | { k: 'hide'; c: RegisterColumn } | { k: 'unhide'; c: RegisterColumn }
  | { k: 'rm-schedule'; c: RegisterColumn } | { k: 'rm-cancel'; c: RegisterColumn } | { k: 'rm-finish'; c: RegisterColumn };

/** 0.15.103: the column types that can carry a default value (the database refuses the others). */
const DEFAULTABLE = ['text', 'long_text', 'email', 'phone', 'link', 'number', 'currency', 'percentage', 'date', 'yes_no', 'list', 'multi_list'];

/** Settings, register columns (contract 0.15.13): the admin adds, edits, orders, hides and removes the columns, sections and name of a register. */
export function RegisterColumns() {
  const [sp] = useSearchParams();
  const k = sp.get('register') || 'gecol';
  if (k === ITEMS_KEY) return <ItemsPage />;
  if (isStreamKey(k)) return <StreamPage menu={k.slice(STREAM_PREFIX.length) as StreamMenu} />;
  return <RegisterColumnsTabs register={k} />;
}

/** Two tabs for a register: its columns, and its structure changes (the proposals made from a modified template, reviewed and approved here; 0.15.401 and 0.15.403). */
function RegisterColumnsTabs({ register }: { register: string }) {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'structure' ? 'structure' : 'columns';
  const props = useStructureProposals();
  const pending = (props.data ?? []).filter((p) => p.register_key === register && p.status === 'pending').length;
  const go = (x: 'columns' | 'structure') => setSp(x === 'structure' ? { register, tab: 'structure' } : { register }, { replace: true });
  return (
    <div className="space-y-3">
      <div role="tablist" aria-label={t('regcols.title')} className="flex gap-1 border-b border-line overflow-x-auto [&>*]:shrink-0 [&>*]:whitespace-nowrap">
        <button type="button" role="tab" aria-selected={tab === 'columns'} className={`btn btn-ghost rounded-b-none ${tab === 'columns' ? 'border-b-2 border-accent font-bold' : ''}`} data-testid="regcols-tab-columns" onClick={() => go('columns')}>{t('struct.tab_columns')}</button>
        <button type="button" role="tab" aria-selected={tab === 'structure'} className={`btn btn-ghost rounded-b-none ${tab === 'structure' ? 'border-b-2 border-accent font-bold' : ''}`} data-testid="regcols-tab-structure" onClick={() => go('structure')}>
          {t('struct.tab_structure')}{pending > 0 && <span className="ms-1 chip" data-testid="regcols-tab-structure-n">{pending}</span>}
        </button>
      </div>
      {tab === 'structure' ? <StructureChangesTab register={register} /> : <RegisterColumnsOf />}
    </div>
  );
}

const ITEMS_KEY = 'wh:items';

/** The one dropdown of the Columns page: the Site Master streams, then every register and log. */
function ColumnsPicker({ value, onChange }: { value: string; onChange: (k: string) => void }) {
  const { t, i18n } = useTranslation();
  const defs = useRegisterDefs();
  const lang = i18n.language;
  return (
    <select className="input w-auto" aria-label={t('regcols.register')} data-testid="regcols-register" value={value} onChange={(e) => onChange(e.target.value)}>
      <optgroup label={t('regcols.group_streams')}>
        {STREAM_MENUS.map((m) => <option key={m} value={STREAM_PREFIX + m}>{t(`studio.columns.menu_${m}`)}</option>)}
      </optgroup>
      <optgroup label={t('itemcols.group')}>
        <option value={ITEMS_KEY}>{t('itemcols.title')}</option>
      </optgroup>
      <optgroup label={t('regcols.group_registers')}>
        {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{(lang === 'ar' && d.name_ar) || d.name_en}</option>)}
      </optgroup>
    </select>
  );
}

function ItemsPage() {
  const { t } = useTranslation();
  const [, setSp] = useSearchParams();
  return (
    <section className="space-y-3" data-testid="page-register-columns">
      <RegisterStatePanel />
      <RegisterRulesPanel />
      <RegisterLinksPanel />
      <LinkFills />
      <TaskSourceRules />
      <div className="card space-y-3 p-4">
        <h2 className="font-bold">{t('regcols.title')}</h2>
        <ColumnsPicker value={ITEMS_KEY} onChange={(k) => setSp({ register: k }, { replace: true })} />
        <ItemColumns />
      </div>
    </section>
  );
}

function StreamPage({ menu }: { menu: StreamMenu }) {
  const { t } = useTranslation();
  const [, setSp] = useSearchParams();
  return (
    <section className="space-y-3" data-testid="page-register-columns">
      <div className="card space-y-3 p-4">
        <h2 className="font-bold">{t('regcols.title')}</h2>
        <ColumnsPicker value={STREAM_PREFIX + menu} onChange={(k) => setSp({ register: k }, { replace: true })} />
        <StreamColumns menu={menu} />
      </div>
    </section>
  );
}

function RegisterColumnsOf() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const key = sp.get('register') || 'gecol';
  const setKey = (k: string) => setSp({ register: k }, { replace: true });
  const scr = useRegisterColumns(key);
  const regDefs = useRegisterDefs();
  const setDefault = useSetColumnDefault(key);
  const setPrefill = useSetColumnPrefill(key);
  const hideCol = useHideColumn(key);
  const removal = useColumnRemoval(key);
  const [grace, setGrace] = useState('14');
  const setDupWarn = useSetColumnWarnDuplicates(key);
  const [dval, setDval] = useState<unknown>('');
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState({ en: '', ar: '' });
  const [sec, setSec] = useState({ en: '', ar: '' });
  const del = useDeleteColumn(key), upd = useUpdateColumn(key), order = useReorderColumns(key), saveSec = useSaveSection(key), delSec = useDeleteSection(key), ren = useRenameRegister(key);
  const impact = useColumnImpact(key, dlg?.k === 'delete' ? dlg.c.code : null);
  const fields = scr.data?.fields ?? [], sections = scr.data?.sections ?? [];
  const close = () => { setDlg(null); setErr(null); };
  const run = async (fn: () => Promise<unknown>, ok: string) => { setErr(null); try { await fn(); toast(ok); close(); } catch (e) { setErr(errText(e, t)); } };
  const secName = (s: string | null | undefined) => { const x = sections.find((y) => y.name_en === s); return x ? (lang === 'ar' && x.name_ar) || x.name_en : s ?? '—'; };
  const [drag, setDrag] = useState<string | null>(null);
  // Edit in place next to the pencil form: a cell saves ONE column through the same update call (audited, a new template version), with the reason typed above the table.
  const [inReason, setInReason] = useState('');
  const SIMPLE = ['text', 'long_text', 'number', 'currency', 'percentage', 'date', 'datetime', 'yes_no', 'email', 'phone', 'link'];
  const saveCol = async (c: RegisterColumn, patch: Partial<RegisterColumnPatch>) => {
    if (inReason.trim().length < 3) throw new Error(t('regcols.inline_need_reason'));
    try { await upd.mutateAsync({ code: c.code, version: c.version, patch: { ...patch, reason: inReason.trim() } as RegisterColumnPatch }); toast(t('regcols.saved')); }
    catch (e) { throw new Error(errText(e, t), { cause: e }); }
  };
  /** Drag and drop: the dragged column takes the place of the one it is dropped on (the arrows are the keyboard way). */
  const dropOn = (onto: string) => {
    if (!drag || drag === onto) { setDrag(null); return; }
    const codes = fields.map((f) => f.code).filter((x) => x !== drag);
    codes.splice(codes.indexOf(onto) + (fields.findIndex((f) => f.code === drag) < fields.findIndex((f) => f.code === onto) ? 1 : 0), 0, drag);
    setDrag(null);
    order.mutate({ codes, reason: t('regcols.reorder_reason') }, { onError: (e) => toast(errText(e, t), 'err') });
  };
  /** 9418 (DAY1-50 phase 2): a hide asks for a reason that is stored with who and when; the four switches are remembered and put back on restore. Every value is kept. */
  const isHidden = (c: RegisterColumn) => !!c.hidden_at || (!c.in_list && !c.in_filter && !c.in_export);
  const doHide = (c: RegisterColumn, hide: boolean, reason: string) => run(async () => {
    const r = await hideCol.mutateAsync({ code: c.code, version: c.version, hide, reason });
    toast(t(hide ? (r.kept_in_template ? 'regcols.hidden_kept_template' : 'regcols.hidden_done') : 'regcols.shown_done'));
  }, '');
  /** 9419 (DAY1-50 phase 3): staged removal. Schedule (grace period), cancel, finish. Finishing retires the column; every value is kept. */
  const doRemoval = (c: RegisterColumn, step: 'schedule' | 'cancel' | 'finish', reason: string) => run(async () => {
    const days = Number(grace);
    await removal.mutateAsync({ code: c.code, version: c.version, step, reason, grace_days: step === 'schedule' ? days : undefined });
    toast(t(`regcols.rm_${step}_done`));
  }, '');
  const graceOver = (c: RegisterColumn) => !c.removal_due_at || Date.parse(c.removal_due_at) <= Date.now();
  const graceOk = Number.isInteger(Number(grace)) && Number(grace) >= 1 && Number(grace) <= 90;
  const move = (c: RegisterColumn, d: -1 | 1) => {
    const codes = fields.map((f) => f.code), i = codes.indexOf(c.code), j = i + d;
    if (j < 0 || j >= codes.length) return;
    [codes[i], codes[j]] = [codes[j]!, codes[i]!];
    order.mutate({ codes, reason: t('regcols.reorder_reason') }, { onError: (e) => toast(errText(e, t), 'err') });
  };

  return (
    <section className="space-y-3" data-testid="page-register-columns">
      <div className="card space-y-3 p-4">
        <h2 className="font-bold">{t('regcols.title')}</h2>
        <p className="text-sm text-mute">{t('regcols.note')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <ColumnsPicker value={key} onChange={setKey} />
          <button type="button" className="btn" data-testid="regcols-rename" onClick={() => { setName({ en: scr.data?.register.name_en ?? '', ar: scr.data?.register.name_ar ?? '' }); setDlg({ k: 'rename' }); }}><Pencil size={14} />{t('regcols.rename_register')}</button>
          <button type="button" className="btn" data-testid="regcols-section-new" onClick={() => { setSec({ en: '', ar: '' }); setDlg({ k: 'section' }); }}><Plus size={14} />{t('regcols.add_section')}</button>
          <button type="button" className="btn btn-accent ms-auto" data-testid="regcols-add" onClick={() => setDlg({ k: 'add' })}><Plus size={14} />{t('regcols.add')}</button>
        </div>
        {scr.isLoading && <p className="text-mute">{t('common.loading')}</p>}
        {scr.isError && <p role="alert" className="text-lateInk">{t('errors.generic')}</p>}

        {sections.length > 0 && <ul className="flex flex-wrap gap-2" data-testid="regcols-sections">
          {sections.map((s) => (
            <li key={s.id} className="chip flex items-center gap-1" data-testid={`regcols-section-${s.id}`}>
              {(lang === 'ar' && s.name_ar) || s.name_en} <span className="text-mute">({s.field_count})</span>
              <button type="button" className="btn btn-ghost p-1" aria-label={t('regcols.rename_section', { name: s.name_en })} onClick={() => { setSec({ en: s.name_en, ar: s.name_ar ?? '' }); setDlg({ k: 'section', s }); }}><Pencil size={12} /></button>
              <button type="button" className="btn btn-ghost p-1" aria-label={t('regcols.delete_section', { name: s.name_en })} disabled={s.field_count > 0} title={s.field_count > 0 ? t('regcols.section_not_empty') : undefined} onClick={() => setDlg({ k: 'section-del', s })}><Trash2 size={12} /></button>
            </li>
          ))}
        </ul>}

        <div className="overflow-x-auto">
          <div className="mb-2 flex flex-wrap items-end gap-2 text-sm" data-testid="regcols-inline-bar">
            <label className="flex-1">{t('regcols.inline_reason')}<input className="input w-full" data-testid="regcols-inline-reason" value={inReason} onChange={(e) => setInReason(e.target.value)} /></label>
            <p className="text-xs text-mute">{t('regcols.inline_hint')}</p>
          </div>
          <table className="w-full text-sm" data-testid="regcols-table">
            <thead className="text-mute"><tr>
              <th className="p-2 text-start">{t('regcols.code')}</th><th className="p-2 text-start">{t('regcols.label_en')}</th><th className="p-2 text-start">{t('regcols.type')}</th>
              <th className="p-2 text-start">{t('regcols.section')}</th><th className="p-2 text-start">{t('regcols.import_aliases')}</th><th className="p-2 text-start">{t('regcols.default_value')}</th><th className="p-2 text-start">{t('regcols.prefill_from_last')}</th><th className="p-2 text-start">{t('regcols.warn_duplicates')}</th><th className="p-2 text-start">{t('regcols.usage')}</th><th className="p-2 text-start">{t('lists.status')}</th><th className="p-2" />
            </tr></thead>
            <tbody>
              {fields.map((c, i) => (
                <tr key={c.code} className={`border-t border-line ${c.is_active ? '' : 'opacity-60'} ${drag === c.code ? 'bg-hover' : ''}`} data-testid={`regcols-row-${c.code}`}
                  onDragOver={(e) => { if (drag) e.preventDefault(); }} onDrop={() => dropOn(c.code)} onDragEnd={() => setDrag(null)}>
                  <td className="mono p-2"><span draggable className="me-1 inline-block cursor-grab text-mute" data-testid={`regcols-grip-${c.code}`} title={t('regcols.drag')} onDragStart={(e) => { setDrag(c.code); const tr = e.currentTarget.closest('tr'); if (tr) e.dataTransfer.setDragImage?.(tr, 0, 0); }}><GripVertical size={14} aria-hidden /></span>{c.code}</td>
                  <td className="p-2"><span className="inline-block min-w-32">{lang === 'ar' && c.label_ar
                    ? <InlineCell value={c.label_ar} dir="rtl" label={t('regcols.label_ar')} testid={`regcols-cell-name-${c.code}`} onCommit={(v) => saveCol(c, { label_ar: v.trim() || null })} />
                    : <InlineCell value={c.label_en} label={t('regcols.label_en')} testid={`regcols-cell-name-${c.code}`} onCommit={(v) => v.trim() ? saveCol(c, { label_en: v.trim() }) : Promise.reject(new Error(t('regcols.inline_need_name')))} />}</span>{c.is_active && isHidden(c) && <span className="chip ms-2" data-testid={`regcols-hidden-${c.code}`}>{t('regcols.hidden')}</span>}{c.is_active && c.hidden_at && <span className="ms-2 text-xs text-mute" data-testid={`regcols-hidden-why-${c.code}`}>{t('regcols.hidden_why', { reason: c.hidden_reason ?? '', date: c.hidden_at.slice(0, 10) })}</span>}{c.removal_state === 'pending' && <span className="chip ms-2" data-testid={`regcols-removal-${c.code}`} title={c.removal_reason ?? ''}>{t('regcols.rm_pending', { date: (c.removal_due_at ?? '').slice(0, 10) })}</span>}{c.removal_state === 'retired' && <span className="chip ms-2" data-testid={`regcols-retired-${c.code}`} title={c.removal_reason ?? ''}>{t('regcols.rm_retired', { date: (c.removed_at ?? '').slice(0, 10) })}</span>}{c.is_system && <span className="chip ms-2" data-testid={`regcols-protected-${c.code}`} title={c.system_reason ?? ''}>{t('regcols.protected')}</span>}</td>
                  <td className="p-2">{!c.is_system && c.is_active && SIMPLE.includes(c.type) && (c.usage?.records_with_value ?? 0) === 0
                    ? <InlineCell kind="select" value={c.type} display={t(`regcols.type_${c.type}`)} options={SIMPLE.map((x) => ({ value: x, label: t(`regcols.type_${x}`) }))} label={t('regcols.type')} testid={`regcols-cell-type-${c.code}`} onCommit={(v) => saveCol(c, { field_type: v as RegisterColumnType })} />
                    : t(`regcols.type_${c.type}`)}</td>
                  <td className="p-2"><InlineCell kind="select" value={c.section ?? ''} display={secName(c.section)} options={[{ value: '', label: '—' }, ...sections.map((x) => ({ value: x.name_en, label: (lang === 'ar' && x.name_ar) || x.name_en }))]} label={t('regcols.section')} testid={`regcols-cell-section-${c.code}`} onCommit={(v) => saveCol(c, { section: v || null })} /></td>
                  <td className="p-2" data-testid={`regcols-aliases-${c.code}`}>
                    <InlineCell value={((c as { import_aliases?: string[] }).import_aliases ?? []).join('; ')} display={((c as { import_aliases?: string[] }).import_aliases ?? []).join('; ') || '—'} label={t('regcols.import_aliases')} testid={`regcols-cell-aliases-${c.code}`}
                      onCommit={(v) => saveCol(c, { import_aliases: v.split(/[;\u061B|]/).map((x) => x.trim()).filter((x) => x !== '') })} />
                  </td>
                  <td className="p-2" data-testid={`regcols-default-${c.code}`}>
                    {(() => { const rf = regDefs.data?.find((d) => d.register_key === key)?.fields.find((x) => x.code === c.code);
                      const dv = (c as { default_value?: unknown }).default_value;
                      return (
                        <span className="inline-flex items-center gap-1">
                          <span className={dv == null ? 'text-mute' : ''}>{dv == null || !rf ? '—' : showValue(rf, dv, lang, t)}</span>
                          {c.is_active && DEFAULTABLE.includes(c.type) && rf && !rf.read_only
                            ? <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-default-edit-${c.code}`} aria-label={t('regcols.default_edit', { code: c.code })} title={t('regcols.default_edit', { code: c.code })}
                                onClick={() => { setDval(dv ?? ''); setDlg({ k: 'default', c }); }}><TextCursorInput size={14} /></button>
                            : null}
                        </span>
                      ); })()}
                  </td>
                  <td className="p-2" data-testid={`regcols-prefill-${c.code}`}>
                    <span className="inline-flex items-center gap-1">
                      <span className={(c as { prefill_from_last?: boolean }).prefill_from_last ? '' : 'text-mute'}>{(c as { prefill_from_last?: boolean }).prefill_from_last ? t('regcols.prefill_on') : '—'}</span>
                      {c.is_active
                        ? <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-prefill-edit-${c.code}`} aria-pressed={(c as { prefill_from_last?: boolean }).prefill_from_last === true} aria-label={t('regcols.prefill_edit', { code: c.code })} title={t('regcols.prefill_edit', { code: c.code })}
                            onClick={() => setDlg({ k: 'prefill', c })}><History size={14} /></button>
                        : null}
                    </span>
                  </td>
                  <td className="p-2" data-testid={`regcols-dupwarn-${c.code}`}>
                    <span className="inline-flex items-center gap-1">
                      <span className={c.warn_duplicates ? '' : 'text-mute'}>{c.warn_duplicates ? t('regcols.warn_duplicates_on') : '—'}</span>
                      {c.is_active && c.type === 'text'
                        ? <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-dupwarn-edit-${c.code}`} aria-pressed={c.warn_duplicates === true} aria-label={t('regcols.warn_duplicates_edit', { code: c.code })} title={t('regcols.warn_duplicates_edit', { code: c.code })}
                            onClick={() => setDlg({ k: 'dupwarn', c })}><AlertTriangle size={14} /></button>
                        : null}
                    </span>
                  </td>
                  <td className="p-2">{c.usage?.records_with_value ?? 0}</td>
                  <td className="p-2">{c.is_active ? t('regcols.active') : t('regcols.inactive')}</td>
                  <td className="whitespace-nowrap p-2 text-end">
                    <button type="button" className="btn btn-ghost p-1" aria-label={t('regcols.move_up', { code: c.code })} disabled={i === 0} onClick={() => move(c, -1)}><ArrowUp size={14} /></button>
                    <button type="button" className="btn btn-ghost p-1" aria-label={t('regcols.move_down', { code: c.code })} disabled={i === fields.length - 1} onClick={() => move(c, 1)}><ArrowDown size={14} /></button>
                    <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-before-${c.code}`} aria-label={t('regcols.add_before', { code: c.code })} title={t('regcols.add_before', { code: c.code })} onClick={() => setDlg({ k: 'add', place: { code: c.code, side: 'before' } })}><Plus size={14} /><ArrowUp size={10} /></button>
                    <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-after-${c.code}`} aria-label={t('regcols.add_after', { code: c.code })} title={t('regcols.add_after', { code: c.code })} onClick={() => setDlg({ k: 'add', place: { code: c.code, side: 'after' } })}><Plus size={14} /><ArrowDown size={10} /></button>
                    <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-edit-${c.code}`} aria-label={t('regcols.edit_title', { code: c.code })} onClick={() => setDlg({ k: 'edit', c })}><Pencil size={14} /></button>
                    {c.is_active && <button type="button" className="btn me-1 px-2 py-0.5 text-xs" data-testid={`regcols-hide-${c.code}`} aria-pressed={isHidden(c)} aria-label={t(isHidden(c) ? 'regcols.show' : 'regcols.hide', { code: c.code })} title={t(isHidden(c) ? 'regcols.show' : 'regcols.hide', { code: c.code })} disabled={hideCol.isPending} onClick={() => setDlg({ k: isHidden(c) ? 'unhide' : 'hide', c })}>{isHidden(c) ? <EyeOff size={14} /> : <Eye size={14} />}<span className="ms-1">{t(isHidden(c) ? 'regcols.show_btn' : 'regcols.hide_btn')}</span></button>}
                    {c.is_active
                      ? <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-delete-${c.code}`} aria-label={t('regcols.delete_title', { code: c.code })} disabled={c.is_system} title={c.is_system ? t('regcols.protected_note', { reason: c.system_reason ?? '' }) : undefined} onClick={() => setDlg({ k: 'delete', c })}><Trash2 size={14} /></button>
                      : <button type="button" className="btn btn-ghost p-1" data-testid={`regcols-reactivate-${c.code}`} aria-label={t('regcols.reactivate', { code: c.code })} onClick={() => setDlg({ k: 'react', c })}><Undo2 size={14} /></button>}
                    {!c.is_active && !c.is_system && (c.removal_state ?? 'none') === 'none' && <button type="button" className="btn ms-1 px-2 py-0.5 text-xs" data-testid={`regcols-rm-schedule-${c.code}`} onClick={() => { setGrace('14'); setDlg({ k: 'rm-schedule', c }); }}>{t('regcols.rm_schedule_btn')}</button>}
                    {!c.is_active && c.removal_state === 'pending' && <>
                      <button type="button" className="btn ms-1 px-2 py-0.5 text-xs" data-testid={`regcols-rm-cancel-${c.code}`} onClick={() => setDlg({ k: 'rm-cancel', c })}>{t('regcols.rm_cancel_btn')}</button>
                      <button type="button" className="btn btn-danger ms-1 px-2 py-0.5 text-xs" data-testid={`regcols-rm-finish-${c.code}`} disabled={!graceOver(c)} title={graceOver(c) ? undefined : t('regcols.rm_wait', { date: (c.removal_due_at ?? '').slice(0, 10) })} onClick={() => setDlg({ k: 'rm-finish', c })}>{t('regcols.rm_finish_btn')}</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ColumnDialog open={dlg?.k === 'add' || dlg?.k === 'edit'} onClose={close} registerKey={key} column={dlg?.k === 'edit' ? dlg.c : undefined} columns={fields} sections={sections} place={dlg?.k === 'add' ? dlg.place : null} />

      <FormDialog inline open={dlg?.k === 'delete'} onClose={close} testid="column-delete" title={dlg?.k === 'delete' ? t('regcols.delete_title', { code: dlg.c.code }) : ''} error={err} busy={del.isPending}
        submitLabel={impact.data?.delete_mode === 'hard' ? t('regcols.delete') : t('regcols.deactivate')}
        onSubmit={(reason) => dlg?.k === 'delete' && void run(async () => { const r = await del.mutateAsync({ code: dlg.c.code, reason }); toast(r.mode === 'deleted' ? t('regcols.deleted') : t('regcols.deactivated')); }, '')}>
        {impact.isLoading && <p className="text-mute">{t('common.loading')}</p>}
        {impact.data && <p data-testid="column-delete-mode">{impact.data.delete_mode === 'hard' ? t('regcols.delete_hard') : t('regcols.delete_deactivate', { count: impact.data.usage.records_with_value ?? 0 })}</p>}
        {(() => { const d = impact.data?.dependencies; return d && ((d.computed_columns?.length ?? 0) > 0 || (d.derive_rules?.length ?? 0) > 0 || (d.link_triggers?.length ?? 0) > 0 || d.in_template) ? (
          <div className="space-y-1" data-testid="column-delete-deps">
            <p className="font-medium">{t('regcols.dep_title')}</p>
            {(d.computed_columns?.length ?? 0) > 0 && <p data-testid="column-delete-dep-computed">{t('regcols.dep_computed', { list: (d.computed_columns ?? []).join(', ') })}</p>}
            {(d.derive_rules?.length ?? 0) > 0 && <p data-testid="column-delete-dep-derive">{t('regcols.dep_derive', { list: (d.derive_rules ?? []).join(', ') })}</p>}
            {(d.link_triggers?.length ?? 0) > 0 && <p data-testid="column-delete-dep-triggers">{t('regcols.dep_triggers', { list: (d.link_triggers ?? []).join(', ') })}</p>}
            {d.in_template && <p data-testid="column-delete-dep-template">{t('regcols.dep_template')}</p>}
          </div>
        ) : null; })()}
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'hide'} onClose={close} testid="column-hide" title={dlg?.k === 'hide' ? t('regcols.hide_title', { code: dlg.c.code }) : ''} error={err} busy={hideCol.isPending} submitLabel={t('regcols.hide_btn')}
        onSubmit={(reason) => dlg?.k === 'hide' && void doHide(dlg.c, true, reason)}>
        <p data-testid="column-hide-note">{t('regcols.hide_note')}</p>
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'unhide'} onClose={close} testid="column-unhide" title={dlg?.k === 'unhide' ? t('regcols.unhide_title', { code: dlg.c.code }) : ''} error={err} busy={hideCol.isPending} submitLabel={t('regcols.show_btn')}
        onSubmit={(reason) => dlg?.k === 'unhide' && void doHide(dlg.c, false, reason)}>
        {dlg?.k === 'unhide' && dlg.c.hidden_reason && <p data-testid="column-unhide-why">{t('regcols.hidden_why', { reason: dlg.c.hidden_reason, date: (dlg.c.hidden_at ?? '').slice(0, 10) })}</p>}
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'rm-schedule'} onClose={close} testid="column-rm-schedule" title={dlg?.k === 'rm-schedule' ? t('regcols.rm_schedule_title', { code: dlg.c.code }) : ''} error={err} busy={removal.isPending} disabled={!graceOk} submitLabel={t('regcols.rm_schedule_btn')}
        onSubmit={(reason) => dlg?.k === 'rm-schedule' && void doRemoval(dlg.c, 'schedule', reason)}>
        <p data-testid="column-rm-schedule-note">{t('regcols.rm_schedule_note')}</p>
        <label className="block text-sm font-semibold" htmlFor="column-rm-grace">{t('regcols.rm_grace')}</label>
        <input id="column-rm-grace" data-testid="column-rm-grace" className="input mt-1 w-24" type="number" min={1} max={90} value={grace} onChange={(e) => setGrace(e.target.value)} />
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'rm-cancel'} onClose={close} testid="column-rm-cancel" title={dlg?.k === 'rm-cancel' ? t('regcols.rm_cancel_title', { code: dlg.c.code }) : ''} error={err} busy={removal.isPending} submitLabel={t('regcols.rm_cancel_btn')}
        onSubmit={(reason) => dlg?.k === 'rm-cancel' && void doRemoval(dlg.c, 'cancel', reason)}>
        {dlg?.k === 'rm-cancel' && <p data-testid="column-rm-cancel-why">{t('regcols.rm_why', { reason: dlg.c.removal_reason ?? '', date: (dlg.c.removal_due_at ?? '').slice(0, 10) })}</p>}
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'rm-finish'} onClose={close} testid="column-rm-finish" title={dlg?.k === 'rm-finish' ? t('regcols.rm_finish_title', { code: dlg.c.code }) : ''} error={err} busy={removal.isPending} danger submitLabel={t('regcols.rm_finish_btn')}
        onSubmit={(reason) => dlg?.k === 'rm-finish' && void doRemoval(dlg.c, 'finish', reason)}>
        <p data-testid="column-rm-finish-note">{t('regcols.rm_finish_note')}</p>
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'default'} onClose={close} testid="column-default" title={dlg?.k === 'default' ? t('regcols.default_title', { code: dlg.c.code }) : ''} error={err} busy={setDefault.isPending}
        onSubmit={(reason) => dlg?.k === 'default' && void run(() => setDefault.mutateAsync({ code: dlg.c.code, version: dlg.c.version, value: dval === '' || dval === undefined ? null : dval, reason }), t('regcols.saved'))}>
        {(() => {
          const rf = dlg?.k === 'default' ? regDefs.data?.find((d) => d.register_key === key)?.fields.find((x) => x.code === dlg.c.code) : undefined;
          return (
            <div className="space-y-2">
              <p className="text-sm text-mute">{t('regcols.default_note')}</p>
              {rf ? <FieldInput field={{ ...rf, read_only: false }} value={dval} onChange={setDval} /> : null}
              <button type="button" className="btn btn-ghost text-sm" data-testid="column-default-clear" onClick={() => setDval('')}>{t('regcols.default_clear')}</button>
            </div>
          );
        })()}
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'prefill'} onClose={close} testid="column-prefill" title={dlg?.k === 'prefill' ? t('regcols.prefill_title', { code: dlg.c.code }) : ''} error={err} busy={setPrefill.isPending}
        submitLabel={dlg?.k === 'prefill' && (dlg.c as { prefill_from_last?: boolean }).prefill_from_last ? t('regcols.prefill_turn_off') : t('regcols.prefill_turn_on')}
        onSubmit={(reason) => dlg?.k === 'prefill' && void run(() => setPrefill.mutateAsync({ code: dlg.c.code, version: dlg.c.version, enabled: !(dlg.c as { prefill_from_last?: boolean }).prefill_from_last, reason }), t('regcols.saved'))}>
        <p className="text-sm text-mute" data-testid="column-prefill-note">{t('regcols.prefill_note')}</p>
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'dupwarn'} onClose={close} testid="column-dupwarn" title={dlg?.k === 'dupwarn' ? t('regcols.warn_duplicates_title', { code: dlg.c.code }) : ''} error={err} busy={setDupWarn.isPending}
        submitLabel={dlg?.k === 'dupwarn' && dlg.c.warn_duplicates ? t('regcols.warn_duplicates_turn_off') : t('regcols.warn_duplicates_turn_on')}
        onSubmit={(reason) => dlg?.k === 'dupwarn' && void run(() => setDupWarn.mutateAsync({ code: dlg.c.code, version: dlg.c.version, enabled: !dlg.c.warn_duplicates, reason }), t('regcols.saved'))}>
        <p className="text-sm text-mute" data-testid="column-dupwarn-note">{t('regcols.warn_duplicates_note')}</p>
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'react'} onClose={close} testid="column-react" title={dlg?.k === 'react' ? t('regcols.reactivate', { code: dlg.c.code }) : ''} error={err} busy={upd.isPending}
        onSubmit={(reason) => dlg?.k === 'react' && void run(() => upd.mutateAsync({ code: dlg.c.code, version: dlg.c.version, patch: { is_active: true, reason } }), t('regcols.saved'))} />

      <FormDialog inline open={dlg?.k === 'section'} onClose={close} testid="section-dialog" title={dlg?.k === 'section' && dlg.s ? t('regcols.rename_section', { name: dlg.s.name_en }) : t('regcols.add_section')} error={err} busy={saveSec.isPending} disabled={!sec.en.trim()}
        onSubmit={(reason) => dlg?.k === 'section' && void run(() => saveSec.mutateAsync({ id: dlg.s?.id, version: dlg.s?.version, name_en: sec.en.trim(), name_ar: sec.ar.trim() || null, reason }), t('regcols.saved'))}>
        <input className="input" data-testid="section-name-en" aria-label={t('regcols.label_en')} placeholder={t('regcols.label_en')} value={sec.en} onChange={(e) => setSec({ ...sec, en: e.target.value })} />
        <input className="input" dir="rtl" data-testid="section-name-ar" aria-label={t('regcols.label_ar')} placeholder={t('regcols.label_ar')} value={sec.ar} onChange={(e) => setSec({ ...sec, ar: e.target.value })} />
      </FormDialog>

      <FormDialog inline open={dlg?.k === 'section-del'} onClose={close} testid="section-delete" title={dlg?.k === 'section-del' ? t('regcols.delete_section', { name: dlg.s.name_en }) : ''} error={err} busy={delSec.isPending}
        onSubmit={(reason) => dlg?.k === 'section-del' && void run(() => delSec.mutateAsync({ id: dlg.s.id, reason }), t('regcols.deleted'))} />

      <FormDialog inline open={dlg?.k === 'rename'} onClose={close} testid="register-rename" title={t('regcols.rename_register')} error={err} busy={ren.isPending} disabled={!name.en.trim()}
        onSubmit={(reason) => void run(() => ren.mutateAsync({ version: scr.data?.register.version, name_en: name.en.trim(), name_ar: name.ar.trim() || null, reason }), t('regcols.saved'))}>
        <input className="input" data-testid="register-name-en" aria-label={t('regcols.label_en')} value={name.en} onChange={(e) => setName({ ...name, en: e.target.value })} />
        <input className="input" dir="rtl" data-testid="register-name-ar" aria-label={t('regcols.label_ar')} value={name.ar} onChange={(e) => setName({ ...name, ar: e.target.value })} />
      </FormDialog>
    </section>
  );
}
