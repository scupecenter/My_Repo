import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplyWbsTemplate, useSaveWbsTemplate, useWbsTemplates } from '@/api/pmoTail';
import { errText } from './FormDialog';
import { Select } from '@/components/ui/Select';

type TplNode = { node_code: string; parent_code?: string | null; kind?: string; name_en: string; name_ar: string;
  dictionary?: string | null; acceptance?: string | null; duration_days: number; raci_role?: string | null;
  predecessors?: string[]; sort_order?: number };
type Tpl = { code: string; name_en: string; name_ar: string; nodes?: TplNode[] };

/** DOM-21: apply a start-up WBS template to the picked site with a preview,
 *  a start date and a reason; created:0 is an error. Administrators can edit
 *  the template names and node durations/names here (server checks admin). */
export function WbsTemplateApply({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const q = useWbsTemplates();
  const apply = useApplyWbsTemplate();
  const save = useSaveWbsTemplate();
  const templates = useMemo(() => ((q.data?.items ?? []) as unknown as Tpl[]), [q.data]);
  const [code, setCode] = useState('');
  const [start, setStart] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState<Tpl | null>(null);
  const tpl = templates.find((x) => x.code === (code || templates[0]?.code));
  const nodes = [...(tpl?.nodes ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  const doApply = () => {
    if (!siteId) { setMsg(t('pmo_wbs.tpl_need_site')); return; }
    if (!tpl || reason.trim().length < 3) return;
    setMsg('');
    apply.mutate({ site: siteId, template_code: tpl.code, start_date: start || undefined, reason: reason.trim() }, {
      onSuccess: (r) => setMsg(t('pmo_wbs.tpl_created', { count: Number(r.created ?? 0) })),
      onError: (e) => setMsg(errText(e) || t('pmo_wbs.tpl_zero')),
    });
  };
  const doSave = () => {
    if (!edit || reason.trim().length < 3) return;
    save.mutate({ code: edit.code, body: { name_en: edit.name_en, name_ar: edit.name_ar, is_active: true,
      nodes: (edit.nodes ?? []).map((n, i) => ({ ...n, sort_order: i })), reason: reason.trim() } }, {
      onSuccess: () => { setMsg(t('pmo_wbs.tpl_saved')); setEdit(null); },
      onError: (e) => setMsg(errText(e)),
    });
  };

  return (
    <fieldset className="space-y-2 rounded-lg border border-line p-2 sm:p-3" data-testid="wbs-template-apply">
      <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.tpl_title')}</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm">{t('pmo_wbs.tpl_pick')}
          <Select className="input mt-1 w-full" data-testid="wbs-tpl-code" value={tpl?.code ?? ''}
            onChange={(e) => { setCode(e.target.value); setEdit(null); }}>
            {templates.map((x) => <option key={x.code} value={x.code}>{ar ? x.name_ar : x.name_en}</option>)}
          </Select></label>
        <label className="text-sm">{t('pmo_wbs.tpl_start')}
          <input type="date" className="input mt-1 w-full" data-testid="wbs-tpl-start" value={start}
            onChange={(e) => setStart(e.target.value)} /></label>
        <label className="text-sm">{t('pmo_wbs.tpl_reason')}
          <input className="input mt-1 w-full" data-testid="wbs-tpl-reason" value={reason} maxLength={1000}
            onChange={(e) => setReason(e.target.value)} /></label>
        <div className="flex items-end gap-2">
          <button type="button" className="btn btn-accent" data-testid="wbs-tpl-apply"
            disabled={!tpl || apply.isPending || reason.trim().length < 3} onClick={doApply}>
            {t('pmo_wbs.tpl_apply')}</button>
          <button type="button" className="btn" data-testid="wbs-tpl-edit" disabled={!tpl}
            onClick={() => tpl && setEdit(JSON.parse(JSON.stringify(tpl)) as Tpl)}>
            {t('pmo_wbs.tpl_editor')}</button>
        </div>
      </div>
      {nodes.length > 0 && (
        <div data-testid="wbs-tpl-preview">
          <p className="text-xs font-semibold text-mute">{t('pmo_wbs.tpl_preview')}</p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {nodes.map((n) => (
              <li key={n.node_code} style={{ paddingInlineStart: `${n.parent_code ? 16 : 0}px` }}>
                {ar ? n.name_ar : n.name_en} · {n.duration_days} {t('pmo_wbs.tpl_days')}
                {(n.predecessors?.length ?? 0) > 0 ? ` · ← ${n.predecessors!.join(', ')}` : ''}
              </li>))}
          </ul>
        </div>)}
      {edit && (
        <div className="space-y-2" data-testid="wbs-tpl-editor">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">{t('pmo_wbs.tpl_name_en')}
              <input className="input mt-1 w-full" value={edit.name_en}
                onChange={(e) => setEdit({ ...edit, name_en: e.target.value })} /></label>
            <label className="text-sm">{t('pmo_wbs.tpl_name_ar')}
              <input className="input mt-1 w-full" value={edit.name_ar}
                onChange={(e) => setEdit({ ...edit, name_ar: e.target.value })} /></label>
          </div>
          {(edit.nodes ?? []).map((n, i) => (
            <div key={n.node_code} className="grid gap-2 sm:grid-cols-3">
              <input className="input w-full" aria-label={t('pmo_wbs.tpl_name_en')} value={n.name_en}
                onChange={(e) => { const ns = [...(edit.nodes ?? [])]; ns[i] = { ...n, name_en: e.target.value }; setEdit({ ...edit, nodes: ns }); }} />
              <input className="input w-full" aria-label={t('pmo_wbs.tpl_name_ar')} value={n.name_ar}
                onChange={(e) => { const ns = [...(edit.nodes ?? [])]; ns[i] = { ...n, name_ar: e.target.value }; setEdit({ ...edit, nodes: ns }); }} />
              <input className="input w-full" aria-label={t('pmo_wbs.tpl_duration')} inputMode="numeric" value={n.duration_days}
                onChange={(e) => { const ns = [...(edit.nodes ?? [])]; ns[i] = { ...n, duration_days: Math.max(1, Number(e.target.value) || 1) }; setEdit({ ...edit, nodes: ns }); }} />
            </div>))}
          <button type="button" className="btn btn-accent" data-testid="wbs-tpl-save"
            disabled={save.isPending || reason.trim().length < 3} onClick={doSave}>{t('pmo_wbs.tpl_save')}</button>
        </div>)}
      {msg && <p role="status" data-testid="wbs-tpl-msg" className="text-sm">{msg}</p>}
    </fieldset>
  );
}
