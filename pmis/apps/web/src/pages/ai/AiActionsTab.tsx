import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiActionProposals, type AiActionProposal } from '@/api/aiActions';
import { QueryFallback } from '@/components/States';
import { AiActionProposalCard } from './AiActionProposalCard';
import { AiActionsLogTab } from './AiActionsLogTab';

/**
 * AI Actions tab: the proposals waiting on a person (each one the unified
 * Action Proposal Card) and, for admins/reviewers, the AI Actions Log. The
 * log sub-tab is hidden when the server says this caller may not see it
 * (can_view_log=false); without that flag it is offered and the log endpoint's
 * own 403 decides. While ai.actions.enabled is false the tab says so and
 * offers nothing to approve.
 */
export function AiActionsTab() {
  const { t } = useTranslation();
  const proposals = useAiActionProposals();
  const [sub, setSub] = useState<'proposals' | 'log'>('proposals');
  // The authoritative proposal a confirm/edit/reject/undo just returned wins
  // over the list copy until the refetch lands, so Undo appears at once.
  const [overrides, setOverrides] = useState<Record<string, AiActionProposal>>({});
  if (!proposals.data) return <QueryFallback queries={[proposals]} testid="aiact-loading" />;
  const { items, enabled, can_view_log } = proposals.data;
  const showLog = can_view_log !== false;
  return (
    <div className="space-y-3" data-testid="aiact">
      <p className="text-sm text-mute">{t('aiactions.note')}</p>
      <div className="flex gap-2" role="tablist" aria-label={t('aiactions.tab')}>
        <button type="button" role="tab" aria-selected={sub === 'proposals'} data-testid="aiact-sub-proposals"
          className="btn" onClick={() => setSub('proposals')}>{t('aiactions.proposals_tab')}</button>
        {showLog && (
          <button type="button" role="tab" aria-selected={sub === 'log'} data-testid="aiact-sub-log"
            className="btn" onClick={() => setSub('log')}>{t('aiactions.log_tab')}</button>
        )}
      </div>
      {sub === 'log' && showLog ? <AiActionsLogTab /> : (
        enabled === false ? (
          <p className="card p-3 text-sm" data-testid="aiact-off">{t('aiactions.off')}</p>
        ) : items.length === 0 ? (
          <p className="card p-3 text-sm text-mute" data-testid="aiact-empty">{t('aiactions.empty')}</p>
        ) : (
          <ul className="space-y-3" data-testid="aiact-list">
            {items.map((item) => {
              const p = overrides[item.id] ?? item;
              return (
                <li key={item.id}>
                  <AiActionProposalCard proposal={p}
                    onUpdated={(next) => setOverrides((o) => ({ ...o, [next.id]: next }))} />
                </li>
              );
            })}
          </ul>
        )
      )}
    </div>
  );
}
