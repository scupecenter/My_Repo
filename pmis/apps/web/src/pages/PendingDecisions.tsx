import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePendingDecisions } from '@/api/pendingDecisions';
import { StandardTable } from '@/components/StandardTable';

const KINDS = ['email_change', 'phone_change', 'access_request', 'structure_proposal', 'link_trigger', 'data_reset', 'site_draft', 'library_form_template', 'task_approval', 'register_approval', 'import_intake', 'steering_committee'];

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
        <StandardTable
          screen="pending-decisions"
          testid="requests-table"
          exportName="pending-decisions"
          rows={q.data.items}
          rowId={(r) => `${r.kind}-${r.ref}`}
          rowTestId={(r) => `request-${r.kind}`}
          cols={[
            { id: 'kind', label: t('requests.col_kind'), w: 160, cell: (r) => (KINDS.includes(r.kind) ? t(`requests.kind_${r.kind}`) : r.kind), text: (r) => r.kind },
            { id: 'title', label: t('requests.col_request'), w: 320, cell: (r) => r.title, text: (r) => r.title },
            { id: 'from', label: t('requests.col_from'), w: 180, cell: (r) => r.requester_name ?? '', text: (r) => r.requester_name ?? '' },
            { id: 'since', label: t('requests.col_since'), w: 180, cell: (r) => fmt(r.requested_at), text: (r) => fmt(r.requested_at) },
            { id: 'age', label: t('requests.col_age'), w: 120, cell: (r) => t('requests.days', { count: days(r.requested_at) }), text: (r) => String(days(r.requested_at)) },
            { id: 'open', label: '', w: 100, action: true, cell: (r) => <Link to={r.door} className="text-accentText" data-testid={`request-open-${r.ref}`}>{t('requests.open')}</Link>, text: () => '' },
          ]}
        />
      )}
    </section>
  );
}
