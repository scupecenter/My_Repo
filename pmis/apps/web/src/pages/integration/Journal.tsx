import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationJournal } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { fmtTs, LinkFilter } from './shared';
import { Table } from '@/components/Table';

/** Journal (26, 40): the one list over inbound requests, outbound deliveries and record links, with the correlation id column. */
export function IntegrationJournal() {
  const { t } = useTranslation();
  const [link, setLink] = useState('');
  const [status, setStatus] = useState('');
  const [day, setDay] = useState('');
  const [cursor, setCursor] = useState('');
  const journal = useIntegrationJournal({ link, status, day, cursor });
  const rows = journal.data?.items ?? [];

  return (
    <section data-testid="integration-journal">
      <div className="mb-2 flex flex-wrap gap-2">
        <LinkFilter value={link} onChange={(v) => { setLink(v); setCursor(''); }} />
        <input className="input" data-testid="integration-filter-status" value={status} onChange={(e) => { setStatus(e.target.value); setCursor(''); }} placeholder={t('integration.filter_status')} aria-label={t('integration.filter_status')} />
        <input type="date" className="input" data-testid="integration-filter-day" value={day} onChange={(e) => { setDay(e.target.value); setCursor(''); }} aria-label={t('integration.filter_day')} />
      </div>
      {journal.isLoading ? <LoadingSkeleton /> : journal.isError ? <ErrorState onRetry={() => void journal.refetch()} /> : !rows.length ? (
        <EmptyState title={t('integration.journal_empty')} hint={t('integration.journal_empty_body')} />
      ) : (
        <>
        <Table caption={t('integration.nav_journal')} className="table" data-testid="integration-journal-table">
          <thead><tr>
            <th>{t('integration.col_at')}</th><th>{t('integration.col_direction')}</th><th>{t('integration.col_link')}</th>
            <th>{t('integration.col_kind')}</th><th>{t('integration.col_status')}</th><th>{t('integration.col_correlation')}</th><th>{t('integration.col_detail')}</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-testid={`journal-${r.id}`}>
                <td className="text-xs">{fmtTs(r.at)}</td>
                <td>{t(`integration.dir_${r.direction}`)}</td>
                <td>{r.link_label ?? '-'}</td>
                <td>{r.kind}</td>
                <td>{r.status}</td>
                <td className="font-mono text-xs">{r.correlation_id ?? '-'}</td>
                <td className="max-w-64 truncate text-xs">{r.detail ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        {journal.data?.page.next_cursor && (
          <button type="button" className="btn mt-2" data-testid="journal-more" onClick={() => setCursor(journal.data!.page.next_cursor!)}>{t('integration.more')}</button>
        )}
        </>
      )}
    </section>
  );
}
