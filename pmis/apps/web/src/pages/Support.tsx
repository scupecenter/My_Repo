import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { useSetSupportTicket, useSupportModule, useSupportTicket, useSupportTickets } from '@/api/support';
import type { SupportTicketRow, SupportTicketStatus } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { ReportProblemButton, TICKET_CATEGORIES } from '@/components/ReportProblem';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const STATUSES: SupportTicketStatus[] = ['open', 'in_progress', 'done', 'rejected'];
const TONE: Record<SupportTicketStatus, string> = { open: 'bg-waitBg text-waitInk', in_progress: 'bg-lateBg text-lateInk', done: 'bg-doneBg text-doneInk', rejected: 'bg-lockBg text-lockInk' };

export const StatusChip = ({ s }: { s: SupportTicketStatus }) => {
  const { t } = useTranslation();
  return <span className={`chip ${TONE[s]}`} data-testid={`support-status-${s}`}>{t(`support.st_${s}`)}</span>;
};

function Detail({ id, admin, onClose }: { id: string; admin: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSupportTicket(id);
  const set = useSetSupportTicket();
  const [status, setStatus] = useState<SupportTicketStatus | null>(null);
  const [reply, setReply] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="support-detail-loading" />;
  const x = q.data;
  const st = status ?? x.status;
  const dirty = st !== x.status || reply.trim() !== '';
  const needReply = st === 'rejected' && reply.trim() === '' && !x.admin_reply;
  return (
    <section className="card space-y-3 p-4" data-testid="support-detail">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 font-bold">{t(`support.cat_${x.category}`)}</h2>
        <StatusChip s={x.status} />
        <button type="button" className="btn min-h-11" data-testid="support-detail-close" onClick={onClose}>{t('common.close')}</button>
      </div>
      <p className="whitespace-pre-wrap text-sm" data-testid="support-detail-text">{x.text}</p>
      {x.screenshot && <img src={x.screenshot} alt={t('support.screenshot')} className="max-h-96 max-w-full rounded border border-line" data-testid="support-detail-shot" />}
      {x.admin_reply && (
        <div className="rounded border border-line p-3" data-testid="support-detail-reply">
          <div className="text-xs font-semibold text-mute">{t('support.reply')}</div>
          <p className="whitespace-pre-wrap text-sm">{x.admin_reply}</p>
        </div>
      )}
      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2" data-testid="support-detail-context">
        {([['support.by', x.user_name], ['support.role', x.role_label], ['support.page', x.page_url], ['support.register', x.register_key], ['support.record', x.record_id], ['support.browser', x.browser], ['support.captured', x.captured_at], ['support.error_label', x.client_error_id]] as const)
          .filter(([, v]) => v).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-mute">{t(k)}</dt><dd className="break-words" dir="ltr">{v}</dd></div>)}
      </dl>
      {x.thread_id && <Link className="btn min-h-11" data-testid="support-detail-thread" to={`/messages/${x.thread_id}`}>{t('support.open_thread')}</Link>}
      {admin && (
        <div className="space-y-2 border-t border-line pt-3" data-testid="support-admin-form">
          <label htmlFor="support-set-status" className="text-sm font-semibold">{t('support.status')}</label>
          <select id="support-set-status" className="input min-h-11 w-full" data-testid="support-set-status" value={st} onChange={(e) => setStatus(e.target.value as SupportTicketStatus)}>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`support.st_${s}`)}</option>)}
          </select>
          <label htmlFor="support-set-reply" className="text-sm font-semibold">{t('support.reply')}</label>
          <textarea id="support-set-reply" className="input min-h-24 w-full" data-testid="support-set-reply" maxLength={5000} value={reply} onChange={(e) => setReply(e.target.value)} />
          {needReply && <p className="text-sm text-lateInk" data-testid="support-reject-needs-reply">{t('support.reject_needs_reply')}</p>}
          {set.isError && <p role="alert" className="text-sm text-lateInk" data-testid="support-set-error">{errText(set.error, t)}</p>}
          <button type="button" className="btn btn-accent min-h-11" data-testid="support-set-save" disabled={!dirty || needReply || set.isPending}
            onClick={() => set.mutate({ id: x.id, version: x.version, status: st !== x.status ? st : undefined, reply: reply.trim() || undefined }, { onSuccess: () => { toast(t('support.saved')); setStatus(null); setReply(''); } })}>{t('common.save')}</button>
        </div>
      )}
    </section>
  );
}

function Row({ x, onOpen, active }: { x: SupportTicketRow; onOpen: () => void; active: boolean }) {
  const { t } = useTranslation();
  return (
    <li>
      <button type="button" data-testid={`support-row-${x.id}`} aria-current={active} onClick={onOpen}
        className={`flex min-h-11 w-full flex-col gap-1 rounded border p-3 text-start ${active ? 'border-accent' : 'border-line'}`}>
        <span className="flex flex-wrap items-center gap-2"><StatusChip s={x.status} /><span className="text-xs text-mute">{t(`support.cat_${x.category}`)}</span>
          {x.has_reply && <span className="chip bg-doneBg text-doneInk">{t('support.replied')}</span>}</span>
        <span className="line-clamp-2 text-sm">{x.text}</span>
        <span className="text-xs text-mute">{[x.user_name, new Date(x.created_at).toLocaleString()].filter(Boolean).join(' · ')}</span>
      </button>
    </li>
  );
}

/** Support tickets: "My reports" for everyone, "Inbox" for administrators. One column on a phone, list and detail side by side on a wide screen. */
export function Support() {
  const { t } = useTranslation();
  const mod = useSupportModule();
  const [sp, setSp] = useSearchParams();
  const admin = mod.data?.is_admin === true;
  const [scope, setScope] = useState<'mine' | 'inbox'>(sp.get('scope') === 'inbox' ? 'inbox' : 'mine');
  const [filter, setFilter] = useState<SupportTicketStatus | ''>('');
  const eff = scope === 'inbox' && admin ? 'inbox' : 'mine';
  const list = useSupportTickets(eff, filter || undefined, mod.data?.enabled === true);
  const sel = sp.get('ticket');
  const open = (id: string | null) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('ticket', id); else n.delete('ticket'); return n; }, { replace: true });
  if (!mod.data) return <QueryFallback queries={[mod]} testid="support-loading" />;
  if (!mod.data.enabled) return <p className="p-4 text-mute" data-testid="support-off">{t('support.off')}</p>;
  return (
    <div className="mx-auto max-w-5xl space-y-3 p-4" data-testid="page-support">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex-1 text-xl font-bold">{t('support.page_title')}</h1>
        <ReportProblemButton label testId="support-new" />
      </div>
      {admin && (
        <div className="flex flex-wrap gap-2" role="tablist">
          {(['mine', 'inbox'] as const).map((s) => <button key={s} type="button" role="tab" aria-selected={eff === s} className={`btn min-h-11 ${eff === s ? 'btn-accent' : ''}`} data-testid={`support-tab-${s}`} onClick={() => { setScope(s); open(null); }}>{t(`support.tab_${s}`)}</button>)}
        </div>
      )}
      {eff === 'inbox' && (
        <div className="flex items-center gap-2">
          <label htmlFor="support-filter" className="text-sm font-semibold">{t('support.status')}</label>
          <select id="support-filter" className="input min-h-11" data-testid="support-filter" value={filter} onChange={(e) => setFilter(e.target.value as SupportTicketStatus | '')}>
            <option value="">{t('support.all')}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`support.st_${s}`)}</option>)}
          </select>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className={sel ? 'hidden lg:block' : ''}>
          {!list.data ? <QueryFallback queries={[list]} testid="support-list-loading" /> : list.data.length === 0
            ? <p className="text-sm text-mute" data-testid="support-empty">{t(eff === 'inbox' ? 'support.empty_inbox' : 'support.empty_mine')}</p>
            : <ul className="space-y-2" data-testid="support-list">{list.data.map((x) => <Row key={x.id} x={x} active={x.id === sel} onOpen={() => open(x.id)} />)}</ul>}
        </div>
        {sel && <Detail key={sel} id={sel} admin={eff === 'inbox'} onClose={() => open(null)} />}
      </div>
      {/* the categories stay listed here so a screen reader hears the full set once */}
      <p className="sr-only">{TICKET_CATEGORIES.map((c) => t(`support.cat_${c}`)).join(', ')}</p>
    </div>
  );
}
