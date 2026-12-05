import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAttendanceApprovals, useDecideManyAttendance } from '@/api/attendance';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * M9 (contract 0.15.2260): the off-site approval queue. The punches waiting for a decision with their age, an overdue chip (setting approval_sla_hours), one decision for the
 * ticked punches with one reason, and the decided ones of the last 30 days. Nothing is decided by itself. The decision is the M4 door (admin.settings, audited).
 */
export function AttendanceApprovals() {
  const { t } = useTranslation();
  const toast = useToast();
  const [tab, setTab] = useState<'pending' | 'decided'>('pending');
  const [{ from, to }] = useState(() => ({ from: iso(new Date(Date.now() - 30 * 86400000)), to: iso(new Date()) }));
  const q = useAttendanceApprovals(tab, from, to);
  const many = useDecideManyAttendance();
  const [sel, setSel] = useState<string[]>([]);
  const [ask, setAsk] = useState<boolean | null>(null);
  const items = q.data?.items ?? [];
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : sel.length < 50 ? [...sel, id] : sel);
  return (
    <section className="card space-y-3 p-4" data-testid="atts-approvals">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('atts.approvals')}</h2>
        {q.data && <span className="chip bg-card2" data-testid="atts-pending-count">{t('atts.pending_count', { n: q.data.pending })}</span>}
        {q.data && q.data.overdue > 0 && <span className="chip bg-card2" data-testid="atts-overdue-count">{t('atts.overdue_count', { n: q.data.overdue, h: q.data.sla_hours })}</span>}
      </div>
      <p className="text-sm text-mute">{t('atts.approvals_note')}</p>
      <div className="flex gap-2">
        <button type="button" className={tab === 'pending' ? 'btn btn-accent' : 'btn'} data-testid="atts-tab-pending" onClick={() => { setTab('pending'); setSel([]); }}>{t('atts.tab_pending')}</button>
        <button type="button" className={tab === 'decided' ? 'btn btn-accent' : 'btn'} data-testid="atts-tab-decided" onClick={() => { setTab('decided'); setSel([]); }}>{t('atts.tab_decided')}</button>
      </div>
      {!q.data ? <QueryFallback queries={[q]} testid="atts-approvals-loading" /> : items.length === 0 ? <p className="text-sm text-mute" data-testid="atts-approvals-empty">{t('atts.approvals_empty')}</p> : (
        <ul className="space-y-2">
          {items.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="atts-approval-row">
              {tab === 'pending' && <input type="checkbox" aria-label={t('atts.select')} data-testid={`atts-sel-${e.id}`} checked={sel.includes(e.id)} onChange={() => toggle(e.id)} />}
              <span className="font-medium">{e.display_name ?? ''}</span>
              <span className="text-mute">{e.site_code ?? ''} · {e.local_date} · {t('atts.distance', { d: e.in_distance_m, r: e.in_radius_m })}</span>
              {tab === 'pending' ? (
                <>
                  <span className="chip bg-card2">{t('atts.age', { h: e.age_hours ?? 0 })}</span>
                  {e.overdue && <span className="chip bg-card2" data-testid="atts-overdue">{t('atts.overdue')}</span>}
                </>
              ) : (
                <span className="chip bg-card2">{t(`att.approval_${e.approval}`)}{e.decided_by_name ? ` · ${e.decided_by_name}` : ''}{e.decision_note ? ` · ${e.decision_note}` : ''}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {tab === 'pending' && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid="atts-sel-all" onClick={() => setSel(items.slice(0, 50).map((e) => e.id))}>{t('atts.select_all')}</button>
          <button type="button" className="btn btn-accent" data-testid="atts-bulk-approve" disabled={sel.length === 0} onClick={() => setAsk(true)}>{t('atts.approve_n', { n: sel.length })}</button>
          <button type="button" className="btn" data-testid="atts-bulk-reject" disabled={sel.length === 0} onClick={() => setAsk(false)}>{t('atts.reject_n', { n: sel.length })}</button>
        </div>
      )}
      {ask !== null && (
        <FormDialog open onClose={() => setAsk(null)} testid="atts-bulk-dialog" title={t(ask ? 'atts.approve_n' : 'atts.reject_n', { n: sel.length })} busy={many.isPending} error={many.isError ? errText(many.error, t) : null}
          onSubmit={(note) => many.mutate({ ids: sel, approve: ask, note }, { onSuccess: (r) => { toast(t('atts.decided_n', { n: r.decided })); setSel([]); setAsk(null); } })} />
      )}
    </section>
  );
}
