import { useRef, useState } from 'react';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useTemplates, downloadTemplate } from '@/api/registers';
import { downloadStructureDifferences, useDecideStructure, useRevertStructure, useStructureProposals, useUploadStructure, type StructureItem, type StructureProposal } from '@/api/structureProposals';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { StructurePolicyCard } from './StructurePolicyCard';
import { useToast } from '@/components/Toast';
import { ICONS, ICON_PROPS } from '@/lib/icons';
import { fmtDateTime } from '@/lib/time';

const STATUS_CLS: Record<string, string> = { pending: 'text-warn', applied: 'text-ok', rejected: 'text-bad', reverted: 'text-mute', approved: 'text-ok' };

/** What an item does to the data, in words: the rows holding a value, and a type change that cannot convert. */
function effectOf(i: StructureItem, t: (k: string, o?: Record<string, unknown>) => string): string {
  const imp = (i.impact ?? {}) as { usage?: { records_with_value?: number }; conversion?: { failed?: number; convertible?: number } | null };
  const parts: string[] = [];
  if (i.create) return t('struct.effect_new');
  const used = imp.usage?.records_with_value ?? 0;
  parts.push(t('struct.effect_rows', { n: used }));
  if (imp.conversion) parts.push(imp.conversion.failed ? t('struct.effect_conv_bad', { n: imp.conversion.failed }) : t('struct.effect_conv_ok', { n: imp.conversion.convertible ?? 0 }));
  return parts.join('. ');
}

/**
 * Settings > Data > Edit through templates (contract 0.15.401, migration 0560; Data entry proposals S1 to S9). The live register templates (download, upload the edited
 * file, view the structure) and the structure proposals that an upload made. Excel never changes the register: the upload makes a proposal that a System Admin reviews
 * and approves (step-up); the approval applies the items through the column doors and a new template version is issued. The same component can be shown in the Data hub.
 */
export function StructureByTemplate() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const tpls = useTemplates();
  const props = useStructureProposals();
  const upload = useUploadStructure();
  const [file, setFile] = useState<File | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ar = i18n.language.startsWith('ar');
  if (!tpls.data || !props.data) return <section className="card p-4" data-testid="page-structure"><QueryFallback queries={[tpls, props]} testid="struct-loading" variant="table" /></section>;
  const regs = tpls.data.filter((x) => x.template_kind === 'register');
  const pending = props.data.filter((p) => p.status === 'pending');
  const nameOf = (x: { name_en: string; name_ar?: string | null }) => (ar && x.name_ar ? x.name_ar : x.name_en);
  const Dl = ICONS.downloadFile, Up = ICONS.upload, Cols = ICONS.columnMap;
  const mineOf = (x: (typeof regs)[number]) => pending.filter((p) => p.register_key === x.register_key).length;
  const stCols: StdCol<(typeof regs)[number]>[] = [
    { id: 'template', label: t('struct.col_template'), w: 280, pinned: true, card: 'title', text: (x) => `${nameOf(x)} ${x.template_id}`, cell: (x) => (
<>
<bdi>{nameOf(x)}</bdi> <span className="text-mute"><bdi>{x.template_id}</bdi></span>
</>) },
    { id: 'register', label: t('struct.col_register'), w: 160, card: 'line', text: (x) => x.register_key ?? '', cell: (x) => (
<>
<bdi>{x.register_key}</bdi>
</>) },
    { id: 'version', label: t('struct.col_version'), w: 90, card: 'line', text: (x) => `v${x.current_version}`, cell: (x) => (
<>
v{x.current_version}
</>) },
    { id: 'state', label: t('struct.col_state'), w: 160, card: 'status', text: (x) => mineOf(x) > 0 ? t('struct.pending_n', { n: mineOf(x) }) : t('struct.none_pending'), cell: (x) => (
<>
{mineOf(x) > 0 ? <span className="text-warn">{t('struct.pending_n', { n: mineOf(x) })}</span> : <span className="text-mute">{t('struct.none_pending')}</span>}
</>) },
    { id: 'actions', label: t('struct.col_actions'), w: 160, card: 'line', action: true, text: () => '', cell: (x) => (
<>
<span className="inline-flex gap-1">
                      <Tip text={t('struct.download')}><button type="button" className="btn btn-ghost p-1" aria-label={t('struct.download')} data-testid={`struct-dl-${x.template_id}`} onClick={() => { void downloadTemplate(x.template_id).catch((e) => toast(errText(e, t))); }}><Dl {...ICON_PROPS} /></button></Tip>
                      <Tip text={t('struct.upload')}><button type="button" className="btn btn-ghost p-1" aria-label={t('struct.upload')} data-testid={`struct-up-${x.template_id}`} onClick={() => input.current?.click()}><Up {...ICON_PROPS} /></button></Tip>
                      <Tip text={t('struct.view')}><Link to={`/admin/settings/registers/columns?register=${x.register_key ?? ''}`} className="btn btn-ghost p-1" aria-label={t('struct.view')} data-testid={`struct-view-${x.template_id}`}><Cols {...ICON_PROPS} /></Link></Tip>
                    </span>
</>) },
  ];
  return (
    <section className="space-y-3" data-testid="page-structure">
      <div className="card space-y-3 p-4">
        <h2 className="font-bold">{t('struct.title')}</h2>
        <p className="rounded bg-waitBg p-2 text-sm text-waitInk" data-testid="struct-note">{t('struct.note')}</p>
        {pending.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid="struct-pending-bar">
            <span className="font-bold text-warn">{t('struct.pending_n', { n: pending.length })}</span>
            {pending.slice(0, 5).map((p) => <button key={p.id} type="button" className="btn btn-ghost" data-testid={`struct-pending-${p.id}`} onClick={() => setOpenId(p.id)}>{p.register_key}</button>)}
          </div>
        )}
        <input ref={input} type="file" accept=".xlsx" className="hidden" data-testid="struct-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ''; }} />
        <StandardTable<(typeof regs)[number]> screen="structure-templates" testid="struct-templates" cols={stCols} rows={regs} rowId={(x) => x.template_id} rowTestId={(x) => `struct-row-${x.template_id}`} noun="items" exportName="structure-templates" />

      </div>
      <StructureReviewPanel items={props.data} openId={openId} setOpenId={setOpenId} />
      <StructurePolicyCard />
      <FormDialog open={!!file} onClose={() => setFile(null)} testid="struct-upload-dialog" title={t('struct.upload_title')} submitLabel={t('struct.upload_submit')} busy={upload.isPending} error={upload.isError ? errText(upload.error, t) : null}
        onSubmit={(reason) => { if (file) upload.mutate({ file, reason }, { onSuccess: (p) => { toast(t('struct.uploaded')); setFile(null); setOpenId(p.id); } }); }}>
        <p className="text-sm" data-testid="struct-upload-file"><bdi>{file?.name}</bdi></p>
        <p className="text-sm text-mute">{t('struct.upload_hint')}</p>
      </FormDialog>
    </section>
  );
}

/**
 * The structure proposals as a list with the review under it. One component for Settings > Data > Edit through templates (all registers) and for
 * Settings > Registers > Columns (the register shown), so the review exists once.
 */
export function StructureReviewPanel({ items, openId, setOpenId }: { items: StructureProposal[]; openId: string | null; setOpenId: (id: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const when = (iso: string) => fmtDateTime(iso, i18n.language);
  const open = items.find((p) => p.id === openId) ?? null;
  const spCols: StdCol<(typeof items)[number]>[] = [
    { id: 'register', label: t('struct.col_register'), w: 160, pinned: true, card: 'title', text: (p) => p.register_key ?? '', cell: (p) => (
<>
<bdi>{p.register_key}</bdi>
</>) },
    { id: 'status', label: t('struct.col_status'), w: 180, card: 'status', text: (p) => t(`struct.status_${p.status}`), cell: (p) => (
<span className={STATUS_CLS[p.status] ?? ''}>
{t(`struct.status_${p.status}`)}{p.blocked_count > 0 && <span className="ms-1 text-bad">({t('struct.blocked_n', { n: p.blocked_count })})</span>}
</span>) },
    { id: 'by', label: t('struct.col_by'), w: 180, card: 'line', text: (p) => (p.submitted_by as { display_name?: string } | null)?.display_name ?? '-', cell: (p) => (
<>
<bdi>{(p.submitted_by as { display_name?: string } | null)?.display_name ?? '-'}</bdi>
</>) },
    { id: 'at', label: t('struct.col_at'), w: 160, card: 'line', text: (p) => when(p.submitted_at), cell: (p) => (
<>
<bdi>{when(p.submitted_at)}</bdi>
</>) },
    { id: 'summary', label: t('struct.col_items'), w: 240, card: 'line', text: (p) => Object.entries(p.summary).map(([k, n]) => `${t(`struct.chg_${k}`)} ${n}`).join(', '), cell: (p) => (
<>
{Object.entries(p.summary).map(([k, n]) => `${t(`struct.chg_${k}`)} ${n}`).join(', ')}
</>) },
    { id: 'review', label: '', w: 110, card: 'line', action: true, text: () => '', cell: (p) => (
<>
<button type="button" className="btn btn-ghost" data-testid={`struct-open-${p.id}`} onClick={() => setOpenId(p.id)}>{t('struct.review')}</button>
</>) },
  ];
  return (
    <>
      <div className="card space-y-2 p-4" data-testid="struct-proposals">
        <h3 className="font-bold">{t('struct.proposals')}</h3>
        {items.length === 0 ? <p className="text-sm text-mute" data-testid="struct-none">{t('struct.no_proposals')}</p> : (
          <StandardTable<(typeof items)[number]> screen="structure-proposals" testid="struct-proposals-table" cols={spCols} rows={items} rowId={(p) => p.id} rowTestId={(p) => `struct-p-${p.id}`} noun="items" exportName="structure-proposals" />

        )}
      </div>
      {open && <Review p={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

function Review({ p, onClose }: { p: StructureProposal; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const decide = useDecideStructure();
  const revert = useRevertStructure();
  const [dlg, setDlg] = useState<'reject' | 'revert' | null>(null);
  const pending = p.status === 'pending';
  const fieldOf = (i: StructureItem) => Object.entries(i.patch).map(([k, v]) => {
    const was = i.from ? (i.from as Record<string, unknown>)[k === 'field_type' ? 'type' : k] : undefined;
    const show = (x: unknown) => (x === null || x === undefined || x === '' ? '-' : typeof x === 'boolean' ? t(x ? 'struct.yes' : 'struct.no') : String(x));
    return i.create ? `${k}: ${show(v)}` : `${k}: ${show(was)} → ${show(v)}`;
  });
  const siCols: StdCol<(typeof p.items)[number]>[] = [
    { id: 'code', label: t('struct.col_code'), w: 120, pinned: true, card: 'title', text: (i) => i.code, cell: (i) => (
<>
<bdi>{i.code}</bdi>
</>) },
    { id: 'change', label: t('struct.col_change'), w: 220, card: 'line', text: (i) => i.changes.map((c) => t(`struct.chg_${c}`)).join(', '), cell: (i) => (
<>
{i.changes.map((c) => t(`struct.chg_${c}`)).join(', ')}
</>) },
    { id: 'diff', label: t('struct.col_diff'), w: 260, card: 'line', text: (i) => fieldOf(i).join('; '), cell: (i) => (
<>
<bdi>{fieldOf(i).join('; ')}</bdi>
</>) },
    { id: 'effect', label: t('struct.col_effect'), w: 260, card: 'status', text: (i) => i.blocked ? `${t('struct.blocked')}: ${t(`struct.block_${i.blocked}`)}` : effectOf(i, t), cell: (i) => (
<>
{i.blocked ? <span className="font-bold text-bad" data-testid={`struct-blocked-${i.code}`}>{t('struct.blocked')}: {t(`struct.block_${i.blocked}`)}</span> : effectOf(i, t)}
</>) },
  ];
  return (
    <section className="card space-y-3 p-4" data-testid="struct-review" aria-label={t('struct.review_title', { reg: p.register_key })}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 font-bold">{t('struct.review_title', { reg: p.register_key })} <span className={STATUS_CLS[p.status] ?? ''}>{t(`struct.status_${p.status}`)}</span></h3>
        <button type="button" className="btn btn-ghost" data-testid="struct-close" onClick={onClose}>{t('common.close')}</button>
      </div>
      <p className="text-sm"><bdi>{(p.submitted_by as { display_name?: string } | null)?.display_name ?? '-'}</bdi> · <bdi>{fmtDateTime(p.submitted_at, i18n.language)}</bdi> · <bdi>{p.reason}</bdi></p>
      {p.needs_two_people && <p className="rounded bg-waitBg p-2 text-sm text-waitInk" data-testid="struct-two">{t('struct.two_people')}</p>}
      <StandardTable<(typeof p.items)[number]> screen="structure-items" testid="struct-items" cols={siCols} rows={p.items} rowId={(i) => i.code} rowTestId={(i) => `struct-item-${i.code}`} rowAttrs={(i) => ({ 'data-blocked': String(!!i.blocked) })} noun="items" exportName="structure-items" />

      {decide.isError && <p className="text-sm text-bad" role="alert" data-testid="struct-error">{errText(decide.error, t)}</p>}
      <div className="flex flex-wrap gap-2">
        {pending && <button type="button" className="btn btn-accent" data-testid="struct-approve" disabled={p.blocked_count > 0 || decide.isPending} title={p.blocked_count > 0 ? t('struct.approve_blocked') : undefined}
          onClick={() => decide.mutate({ id: p.id, action: 'approve' }, { onSuccess: () => toast(t('struct.applied')) })}>{t('struct.approve')}</button>}
        {pending && <button type="button" className="btn" data-testid="struct-reject" onClick={() => setDlg('reject')}>{t('struct.reject')}</button>}
        <button type="button" className="btn" data-testid="struct-diff" onClick={() => { void downloadStructureDifferences(p.id).catch((e) => toast(errText(e, t))); }}>{t('struct.differences')}</button>
        {p.status === 'applied' && <button type="button" className="btn" data-testid="struct-revert" onClick={() => setDlg('revert')}>{t('struct.revert')}</button>}
      </div>
      <FormDialog open={dlg === 'reject'} onClose={() => setDlg(null)} testid="struct-reject-dialog" title={t('struct.reject')} submitLabel={t('struct.reject')} busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
        onSubmit={(note) => decide.mutate({ id: p.id, action: 'reject', note }, { onSuccess: () => setDlg(null) })} />
      <FormDialog open={dlg === 'revert'} onClose={() => setDlg(null)} testid="struct-revert-dialog" title={t('struct.revert')} submitLabel={t('struct.revert')} busy={revert.isPending} error={revert.isError ? errText(revert.error, t) : null}
        onSubmit={(reason) => revert.mutate({ id: p.id, reason }, { onSuccess: () => { toast(t('struct.reverted')); setDlg(null); onClose(); } })}>
        <p className="text-sm text-mute">{t('struct.revert_hint')}</p>
      </FormDialog>
    </section>
  );
}

/** Settings > Registers > Columns, tab "Structure changes": the proposals of the register shown, their review, and the rules (the same components as Data > Edit through templates). */
export function StructureChangesTab({ register }: { register: string }) {
  const { t } = useTranslation();
  const props = useStructureProposals();
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <section className="space-y-3" data-testid="page-structure-changes">
      <p className="text-sm text-mute">{t('struct.tab_note')}</p>
      {!props.data ? <div className="card p-4"><QueryFallback queries={[props]} testid="struct-tab-loading" variant="table" /></div>
        : <StructureReviewPanel items={props.data.filter((p) => p.register_key === register)} openId={openId} setOpenId={setOpenId} />}
      <StructurePolicyCard />
    </section>
  );
}
