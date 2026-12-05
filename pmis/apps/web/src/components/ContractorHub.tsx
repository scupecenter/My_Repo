import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CONTRACTOR_HUB_SEED, useContractorHubSettings, type ContractorKeyCard, type ContractorWidget } from '@/api/contractorHub';
import { useCompanyCompliance } from '@/api/companies';
import { useEntityRelated, type EntityRelatedGroup } from '@/api/entityRelated';
import { useContractorPerformance } from '@/api/settings';
import { CONTRACTOR_HUB_IDS, HubGrid, anyHubWidget, HubWidget, type HubWidgetDef } from './HubWidget';
import type { Concept } from '@/lib/icons';

function Stat({ label, value, testid, tone }: { label: string; value: ReactNode; testid: string; tone?: 'late' }) {
  return (
    <div className="flex items-baseline justify-between gap-2" data-testid={testid}>
      <span className="text-sm text-mute">{label}</span>
      <span className={`text-lg font-bold ${tone === 'late' ? 'text-lateInk' : ''}`}>{value}</span>
    </div>
  );
}

/** The hub definition as data: one entry per card, with its icon and where its numbers come from. Settings (ui.features contractor_hub) shows or hides each card and sets the register keys of the count cards. */
export const CONTRACTOR_HUB_DEFINITION: { id: ContractorWidget; icon: Concept; keyCard?: ContractorKeyCard }[] = [
  { id: 'orders', icon: 'forms', keyCard: 'orders' }, { id: 'teams', icon: 'contractor' }, { id: 'score', icon: 'dashboard' }, { id: 'docs', icon: 'forms' },
  { id: 'snags', icon: 'camera' }, { id: 'issues', icon: 'dashboard', keyCard: 'issues' }, { id: 'ncr', icon: 'dashboard', keyCard: 'ncr' }, { id: 'delay', icon: 'dashboard', keyCard: 'delay' },
];

const countKeys = (groups: EntityRelatedGroup[] | undefined, keys: string[]) => (groups ?? []).filter((g) => g.group === 'register' && g.register_key !== null && keys.includes(g.register_key)).reduce((n, g) => n + g.count, 0);

/**
 * The contractor hub of one company: one card per area (orders, teams, score, documents, snags, issues, NCR, delay), drawn from the same
 * hub definition and widget as the Data and Finance hubs. Read only: every number comes from the performance row and the records linked to the company
 * (GET /entities/company/{id}/related, which checks the caller's rights and regions itself); a card the caller cannot read shows no number. Which cards
 * show, and which register keys each count card reads, are set in Settings > Screens > Contractor hub.
 */
export function ContractorHub({ party }: { party: string }) {
  const { t } = useTranslation();
  const cfg = useContractorHubSettings();
  const perf = useContractorPerformance();
  const rel = useEntityRelated('company', party);
  const comp = useCompanyCompliance(party);
  const row = perf.data?.items.find((r) => r.party_id === party);
  const groups = rel.data;
  const keys = (c: ContractorKeyCard) => cfg.keys[c] ?? CONTRACTOR_HUB_SEED.keys[c];
  const dash = '—';
  const body: Record<ContractorWidget, () => ReactNode> = {
    orders: () => (<>
      <Stat label={t('chub.orders_open')} value={row ? `${row.orders.open} / ${row.orders.total}` : dash} testid="ch-orders-open" />
      <Stat label={t('chub.linked_records')} value={groups ? countKeys(groups, keys('orders')) : dash} testid="ch-orders-linked" />
    </>),
    teams: () => <Stat label={t('chub.tasks_assigned')} value={groups ? groups.filter((g) => g.group === 'task').reduce((n, g) => n + g.count, 0) : dash} testid="ch-teams-tasks" />,
    score: () => (<>
      <Stat label={t('chub.level')} value={row ? t(`contractorPerf.level_${row.level}`, { defaultValue: row.level }) : dash} testid="ch-score-level" tone={row && row.level === 'red' ? 'late' : undefined} />
      <Stat label={t('chub.quality_fail')} value={row?.quality.fail_pct == null ? dash : `${Math.round(row.quality.fail_pct)}%`} testid="ch-score-quality" />
      <Stat label={t('chub.contract')} value={!row ? dash : row.contract.days_left == null ? t('chub.no_contract') : t('chub.days_left', { n: row.contract.days_left })} testid="ch-score-contract" />
    </>),
    docs: () => <Stat label={t('chub.docs_status')} value={comp.data ? t(`chub.docs_${comp.data.status}`, { defaultValue: comp.data.status }) : dash} testid="ch-docs-status" tone={comp.data && (comp.data.status === 'expired' || comp.data.status === 'missing') ? 'late' : undefined} />,
    snags: () => (<>
      <Stat label={t('chub.snags_open')} value={row ? `${row.snags.open} / ${row.snags.total}` : dash} testid="ch-snags-open" />
      <Stat label={t('chub.snags_overdue')} value={row ? row.snags.overdue : dash} testid="ch-snags-overdue" tone={row && row.snags.overdue > 0 ? 'late' : undefined} />
    </>),
    issues: () => (<>
      <Stat label={t('chub.issues_open')} value={row ? `${row.issues_open} / ${row.issues_total}` : dash} testid="ch-issues-open" />
      <Stat label={t('chub.linked_records')} value={groups ? countKeys(groups, keys('issues')) : dash} testid="ch-issues-linked" />
    </>),
    ncr: () => <Stat label={t('chub.linked_records')} value={groups ? countKeys(groups, keys('ncr')) : dash} testid="ch-ncr-linked" />,
    delay: () => (<>
      <Stat label={t('chub.delay_days')} value={row ? row.delay_days : dash} testid="ch-delay-days" tone={row && row.delay_days > 0 ? 'late' : undefined} />
      <Stat label={t('chub.delay_damages')} value={groups ? countKeys(groups, keys('delay')) : dash} testid="ch-delay-damages" />
    </>),
  };
  const defs: HubWidgetDef[] = CONTRACTOR_HUB_DEFINITION.map((d) => ({
    id: d.id, enabled: cfg.widgets[d.id], render: () => <HubWidget ids={CONTRACTOR_HUB_IDS} id={d.id} icon={d.icon} title={t(`chub.w_${d.id}`)}>{body[d.id]()}</HubWidget>,
  }));
  return (
    <section className="space-y-2" data-testid="contractor-hub">
      <h2 className="text-lg font-bold">{t('chub.title')}</h2>
      {anyHubWidget(defs) ? <HubGrid defs={defs} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" /> : <p className="text-sm text-mute" data-testid="ch-all-hidden">{t('chub.all_hidden')}</p>}
    </section>
  );
}
