import { useTranslation } from 'react-i18next';
import { useAiActionsLog, type AiActionLogRow } from '@/api/aiActions';
import { ApiError } from '@/api/client';
import { QueryFallback } from '@/components/States';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { fmtDateTime } from '@/lib/time';
import { proposalChanges } from './AiActionProposalCard';

/**
 * AI Actions Log: admin/reviewer only. The server enforces that (403 for
 * everyone else, and this tab then says who it is for); when the proposals
 * payload carries can_view_log=false the parent does not offer the tab at all.
 * Every executed, rejected, failed and undone action is one row with who it
 * ran as, who approved it, the mode and capability, the project, the
 * Before/After that was applied, its status, undo status and error.
 */
function beforeAfter(row: AiActionLogRow): string {
  const changes = proposalChanges({
    id: row.proposal_id ?? row.id, title: row.title ?? '', capability: row.capability,
    risk: 'low', status: 'executed', changes: row.changes, before: row.before, after: row.after,
  });
  if (!changes.length) return '—';
  const fmt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return changes.map((c) => `${c.label ?? c.field}: ${fmt(c.before)} -> ${fmt(c.after)}`).join('; ');
}

export function AiActionsLogTab() {
  const { t, i18n } = useTranslation();
  const log = useAiActionsLog();
  if (log.isError && log.error instanceof ApiError && log.error.status === 403) {
    return <p className="card p-3 text-sm text-mute" data-testid="aiact-log-blocked">{t('aiactions.log_blocked')}</p>;
  }
  if (!log.data) return <QueryFallback queries={[log]} testid="aiact-log-loading" />;
  const items = log.data.items;
  if (!items.length) return <p className="card p-3 text-sm text-mute" data-testid="aiact-log-empty">{t('aiactions.log_empty')}</p>;
  return (
    <div className="overflow-x-auto" data-testid="aiact-log">
      <Table caption={t('aiactions.log_title')}>
        <THead>
          <Tr>
            <Th>{t('aiactions.log_when')}</Th>
            <Th>{t('aiactions.log_acting_user')}</Th>
            <Th>{t('aiactions.log_approved_by')}</Th>
            <Th>{t('aiactions.mode')}</Th>
            <Th>{t('aiactions.capability')}</Th>
            <Th>{t('aiactions.project')}</Th>
            <Th>{t('aiactions.log_before_after')}</Th>
            <Th>{t('aiactions.log_status')}</Th>
            <Th>{t('aiactions.log_undo_status')}</Th>
            <Th>{t('aiactions.log_error')}</Th>
          </Tr>
        </THead>
        <TBody>
          {items.map((r) => (
            <Tr key={r.id} data-testid={`aiact-log-row-${r.id}`}>
              <Td>{fmtDateTime(r.executed_at ?? r.created_at, i18n.language) || '—'}</Td>
              <Td><span dir="ltr">{r.acting_user_id ?? '—'}</span></Td>
              <Td><span dir="ltr">{r.approved_by ?? '—'}</span></Td>
              <Td>{r.mode ? t(`aiactions.mode_${r.mode}`, { defaultValue: String(r.mode) }) : '—'}</Td>
              <Td><span dir="ltr">{r.capability}</span></Td>
              <Td><span dir="ltr">{r.project_id ?? '—'}</span></Td>
              <Td className="min-w-48 whitespace-pre-wrap">{beforeAfter(r)}</Td>
              <Td>{t(`aiactions.status_${r.status}`, { defaultValue: r.status })}</Td>
              <Td>{r.undo_status ? t(`aiactions.undo_status_${r.undo_status}`, { defaultValue: r.undo_status }) : '—'}</Td>
              <Td className="text-danger">{r.error ?? '—'}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
