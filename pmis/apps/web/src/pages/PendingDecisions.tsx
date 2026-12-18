import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePendingDecisions } from '@/api/pendingDecisions';

const KINDS = ['email_change', 'phone_change', 'access_request', 'structure_proposal', 'link_trigger', 'data_reset', 'site_draft', 'library_form_template'];

/**
 * Requests (U-02 step 1): every request that waits for your decision, from all the request tables, oldest first. Read only: the Open link goes to the screen
 * where that kind is decided, with its own rules. You see the kinds you may decide and no others.
 */
export function PendingDecisions() {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState('');
  const q = usePendingDecisions(kind || undefined);
  const counts = q.data?.counts ?? {};
  const [now] = useState(() => Date.now()); // when the screen was opened: the age of a request is read against it, and the next load re-reads it
  const fmt = (v: string) => new Date(v).toLocaleString(i18n.language);
  const days = (v: string) => Math.max(0, Math.floor((now - new Date(v).getTime()) / 86_400_000));
  return (
    <section className="space-y-4" data-testid="page-pending-decisions">
      <div>
        <Link to="/approvals" className="text-sm text-accentText">{t('requests.back')}</Link>
        <h1 className="text-2xl font-bold">{t('requests.title')}</h1>
        <p className="text-mute">{t('requests.note')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t('requests.kind')}>
        <button type="button" data-testid="requests-kind-all" aria-pressed={kind === ''} onClick={() => setKind('')} className={`chip border border-line ${kind === '' ? 'bg-bg font-semibold' : ''}`}>{t('requests.all')}</button>
        {KINDS.map((k) => (
          <button key={k} type="button" data-testid={`requests-kind-${k}`} aria-pressed={kind === k} onClick={() => setKind(k)} className={`chip border border-line ${kind === k ? 'bg-bg font-semibold' : ''}`}>
            {t(`requests.kind_${k}`)}{counts[k] ? <b className="ms-1 tnum">{counts[k]}</b> : null}
          </button>
        ))}
      </div>
      {(q.data?.unavailable ?? []).map((k) => (
        <p key={k} className="text-lateInk" role="alert" data-testid={`requests-unavailable-${k}`}>{(KINDS.includes(k) ? t(`requests.kind_${k}`) : k) + ': ' + t('requests.source_unavailable')}</p>
      ))}
      {q.isLoading && <p className="text-mute" role="status">{t('common.loading')}</p>}
      {q.isError && <p className="text-lateInk" role="alert">{t('requests.load_failed')}</p>}
      {q.data && q.data.items.length === 0 && <p className="text-mute" data-testid="requests-empty">{t('requests.empty')}</p>}
      {q.data && q.data.items.length > 0 && (
        <table className="w-full text-sm" data-testid="requests-table">
          <thead><tr className="text-mute"><th className="p-2 text-start">{t('requests.col_kind')}</th><th className="p-2 text-start">{t('requests.col_request')}</th><th className="p-2 text-start">{t('requests.col_from')}</th><th className="p-2 text-start">{t('requests.col_since')}</th><th className="p-2 text-start">{t('requests.col_age')}</th><th className="p-2" /></tr></thead>
          <tbody>
            {q.data.items.map((r) => (
              <tr key={`${r.kind}-${r.ref}`} className="border-t border-line" data-testid={`request-${r.kind}`}>
                <td className="p-2">{KINDS.includes(r.kind) ? t(`requests.kind_${r.kind}`) : r.kind}</td>
                <td className="p-2">{r.title}</td>
                <td className="p-2">{r.requester_name ?? ''}</td>
                <td className="p-2">{fmt(r.requested_at)}</td>
                <td className="p-2 tnum">{t('requests.days', { count: days(r.requested_at) })}</td>
                <td className="p-2"><Link to={r.door} className="text-accentText" data-testid={`request-open-${r.ref}`}>{t('requests.open')}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
