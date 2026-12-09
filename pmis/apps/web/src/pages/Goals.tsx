import { Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGoal, useGoals, useLinkGoal, useRefreshKeyResult, useSaveGoal, useSaveKeyResult, type OkrGoal } from '@/api/okr';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';

const TONE: Record<string, string> = { on_track: 'bg-openBg text-openInk', at_risk: 'bg-waitBg text-waitInk', off_track: 'bg-lateBg text-lateInk', no_results: 'bg-card2 text-mute' };
const nowYear = () => String(new Date().getFullYear());

/** I-7 (0.15.5004): the company goals (OKR). A key result is recomputed from its source register, never typed. */
export function Goals() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const list = useGoals();
  const [sel, setSel] = useState<string | null>(null);
  const detail = useGoal(sel);
  const saveGoal = useSaveGoal(), saveKr = useSaveKeyResult(), refresh = useRefreshKeyResult(), link = useLinkGoal();
  const [dlg, setDlg] = useState<null | 'goal' | 'kr' | 'link'>(null);
  const [g, setG] = useState({ title_en: '', title_ar: '', period: nowYear(), status: 'draft' as 'draft' | 'active' | 'closed' });
  const [k, setK] = useState({ title_en: '', metric: 'count' as 'count' | 'sum' | 'avg' | 'pct', target: '1', source_register: '', source_field: '', source_filter: '' });
  const [l, setL] = useState({ kind: 'record' as 'project' | 'task' | 'record', ref_id: '' });
  const name = (x: { title_en: string; title_ar?: string | null }) => (i18n.language === 'ar' && x.title_ar) || x.title_en;
  const done = () => { toast(t('okr.saved')); setDlg(null); };
  const filter = () => { const o: Record<string, string> = {}; for (const p of k.source_filter.split(',')) { const [a, ...b] = p.split('='); if (a?.trim() && b.length) o[a.trim()] = b.join('=').trim(); } return o; };
  if (list.isError) return <ErrorState onRetry={() => void list.refetch()} testid="goals-error" />;
  if (!list.data) return <LoadingSkeleton testid="goals-loading" />;
  const d = detail.data;
  return (
    <div data-testid="page-goals">
      <PageHeader title={t('okr.title')} subtitle={t('okr.subtitle')} testid="goals-header" />
      <div className="mb-3"><button className="btn btn-accent" data-testid="goal-new" onClick={() => { setG({ title_en: '', title_ar: '', period: nowYear(), status: 'draft' }); setDlg('goal'); }}><Plus size={14} />{t('okr.new')}</button></div>
      {list.data.items.length === 0 ? <EmptyState title={t('okr.empty')} testid="goals-empty" /> : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.items.map((x: OkrGoal) => (
            <li key={x.id} className={`card p-3 ${sel === x.id ? 'ring-2 ring-accent' : ''}`} data-testid={`goal-${x.id}`} data-health={x.health}>
              <button className="w-full text-start" data-testid={`goal-open-${x.id}`} onClick={() => setSel(x.id)}>
                <div className="flex items-center gap-2"><b className="flex-1">{name(x)}</b><span className={`chip ${TONE[x.health]}`}>{t(`okr.health_${x.health}`)}</span></div>
                <p className="text-sm text-mute"><span className="mono">{x.period}</span> · {t(`okr.status_${x.status}`)}{x.owner_name ? ` · ${x.owner_name}` : ''}</p>
                <div className="mt-2 h-2 rounded bg-card2"><div className="h-2 rounded bg-accent" style={{ width: `${Math.min(100, x.progress_pct)}%` }} /></div>
                <p className="mt-1 text-xs text-mute">{x.progress_pct}% · {t('okr.kr_count', { n: x.key_results })} · {t('okr.link_count', { n: x.links })}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
      {sel && d && (
        <section className="card mt-4 space-y-3 p-4" data-testid="goal-detail">
          <h2 className="text-lg font-bold">{name(d)}</h2>
          <p className="text-sm text-mute">{t('okr.progress')}: <b data-testid="goal-progress">{d.health.progress_pct}%</b> · {t(`okr.health_${d.health.status}`)}</p>
          <table className="w-full text-sm" data-testid="goal-krs">
            <thead><tr className="text-start text-mute"><th className="text-start">{t('okr.kr')}</th><th className="text-start">{t('okr.metric')}</th><th className="text-start">{t('okr.current')}</th><th className="text-start">{t('okr.target')}</th><th /></tr></thead>
            <tbody>
              {d.key_results.map((r) => (
                <tr key={r.id} data-testid={`kr-${r.id}`}>
                  <td>{name(r)}<div className="mono text-xs text-mute">{r.source_register ?? ''}{r.source_field ? `.${r.source_field}` : ''}</div></td>
                  <td>{t(`okr.metric_${r.metric}`)}</td><td>{r.current}</td><td>{r.target}</td>
                  <td>{d.can_edit && <button className="btn btn-ghost" data-testid={`kr-refresh-${r.id}`} aria-label={t('okr.refresh')} disabled={refresh.isPending} onClick={() => refresh.mutate({ goal: d.id, id: r.id })}><RefreshCw size={14} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-sm">{t('okr.links')}: {d.links.length === 0 ? '-' : d.links.map((x) => <span key={x.id} className="chip me-1">{t(`okr.kind_${x.kind}`)} <span className="mono">{x.ref_id.slice(0, 8)}</span></span>)}</p>
          {d.can_edit ? (
            <div className="flex gap-2">
              <button className="btn" data-testid="kr-add" onClick={() => { setK({ title_en: '', metric: 'count', target: '1', source_register: '', source_field: '', source_filter: '' }); setDlg('kr'); }}>{t('okr.add_kr')}</button>
              <button className="btn" data-testid="goal-link-add" onClick={() => { setL({ kind: 'record', ref_id: '' }); setDlg('link'); }}>{t('okr.add_link')}</button>
            </div>
          ) : <p className="text-sm text-mute">{t('okr.read_only')}</p>}
        </section>
      )}
      {dlg === 'goal' && (
        <FormDialog open onClose={() => setDlg(null)} testid="goal-dialog" title={t('okr.new')} busy={saveGoal.isPending} error={saveGoal.isError ? errText(saveGoal.error, t) : null} disabled={!g.title_en.trim() || !/^\d{4}(-Q[1-4])?$/.test(g.period)}
          onSubmit={(reason) => saveGoal.mutate({ id: null, body: { title_en: g.title_en.trim(), title_ar: g.title_ar.trim() || null, period: g.period, status: g.status, reason } }, { onSuccess: (r) => { setSel(r.id); done(); } })}>
          <label className="block text-sm">{t('okr.name_en')}<input className="input mt-1" data-testid="goal-title-en" value={g.title_en} maxLength={200} onChange={(e) => setG({ ...g, title_en: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.name_ar')}<input className="input mt-1" dir="rtl" data-testid="goal-title-ar" value={g.title_ar} maxLength={200} onChange={(e) => setG({ ...g, title_ar: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.period')}<input className="input mt-1" data-testid="goal-period" value={g.period} placeholder="2026 / 2026-Q4" onChange={(e) => setG({ ...g, period: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.status')}
            <select className="input mt-1" data-testid="goal-status" value={g.status} onChange={(e) => setG({ ...g, status: e.target.value as typeof g.status })}>
              {(['draft', 'active', 'closed'] as const).map((s) => <option key={s} value={s}>{t(`okr.status_${s}`)}</option>)}
            </select>
          </label>
        </FormDialog>
      )}
      {dlg === 'kr' && d && (
        <FormDialog open onClose={() => setDlg(null)} testid="kr-dialog" title={t('okr.add_kr')} busy={saveKr.isPending} error={saveKr.isError ? errText(saveKr.error, t) : null} disabled={!k.title_en.trim() || !(Number(k.target) >= 0)}
          onSubmit={(reason) => saveKr.mutate({ goal: d.id, id: null, body: { title_en: k.title_en.trim(), metric: k.metric, target: Number(k.target), source_register: k.source_register.trim() || null, source_field: k.source_field.trim() || null, source_filter: filter(), reason } }, { onSuccess: done })}>
          <label className="block text-sm">{t('okr.kr')}<input className="input mt-1" data-testid="kr-title" value={k.title_en} maxLength={200} onChange={(e) => setK({ ...k, title_en: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.metric')}
            <select className="input mt-1" data-testid="kr-metric" value={k.metric} onChange={(e) => setK({ ...k, metric: e.target.value as typeof k.metric })}>
              {(['count', 'sum', 'avg', 'pct'] as const).map((m) => <option key={m} value={m}>{t(`okr.metric_${m}`)}</option>)}
            </select>
          </label>
          <label className="block text-sm">{t('okr.target')}<input className="input mt-1" type="number" min={0} data-testid="kr-target" value={k.target} onChange={(e) => setK({ ...k, target: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.source_register')}<input className="input mt-1" data-testid="kr-register" value={k.source_register} placeholder="risks" onChange={(e) => setK({ ...k, source_register: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.source_field')}<input className="input mt-1" data-testid="kr-field" value={k.source_field} onChange={(e) => setK({ ...k, source_field: e.target.value })} /></label>
          <label className="block text-sm">{t('okr.source_filter')}<input className="input mt-1" data-testid="kr-filter" value={k.source_filter} placeholder="status=Closed" onChange={(e) => setK({ ...k, source_filter: e.target.value })} /></label>
        </FormDialog>
      )}
      {dlg === 'link' && d && (
        <FormDialog open onClose={() => setDlg(null)} testid="goal-link-dialog" title={t('okr.add_link')} busy={link.isPending} error={link.isError ? errText(link.error, t) : null} disabled={!/^[0-9a-f-]{36}$/i.test(l.ref_id.trim())}
          onSubmit={(reason) => link.mutate({ goal: d.id, body: { kind: l.kind, ref_id: l.ref_id.trim(), reason } }, { onSuccess: done })}>
          <label className="block text-sm">{t('okr.link_kind')}
            <select className="input mt-1" data-testid="goal-link-kind" value={l.kind} onChange={(e) => setL({ ...l, kind: e.target.value as typeof l.kind })}>
              {(['project', 'task', 'record'] as const).map((s) => <option key={s} value={s}>{t(`okr.kind_${s}`)}</option>)}
            </select>
          </label>
          <label className="block text-sm">{t('okr.link_id')}<input className="input mt-1 mono" data-testid="goal-link-id" value={l.ref_id} onChange={(e) => setL({ ...l, ref_id: e.target.value })} /></label>
        </FormDialog>
      )}
    </div>
  );
}
