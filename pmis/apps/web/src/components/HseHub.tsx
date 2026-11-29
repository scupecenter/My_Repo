import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HSE_HUB_SEED, useHseHubSettings, type HseKeyCard, type HseWidget } from '@/api/hseHub';
import { useEntityRelated, type EntityRelatedGroup } from '@/api/entityRelated';
import { useContractorPerformance } from '@/api/settings';
import { HSE_HUB_IDS, HubGrid, anyHubWidget, HubWidget, type HubWidgetDef } from './HubWidget';
import type { Concept } from '@/lib/icons';

function Stat({ label, value, testid, tone }: { label: string; value: ReactNode; testid: string; tone?: 'late' }) {
  return (
    <div className="flex items-baseline justify-between gap-2" data-testid={testid}>
      <span className="text-sm text-mute">{label}</span>
      <span className={`text-lg font-bold ${tone === 'late' ? 'text-lateInk' : ''}`}>{value}</span>
    </div>
  );
}

/** The HSE and quality hub as data, on the same hub shell as the contractor hub: one entry per card, its icon and the register keys a count card reads (Settings > Screens > HSE and quality hub). */
export const HSE_HUB_DEFINITION: { id: HseWidget; icon: Concept; keyCard?: HseKeyCard }[] = [
  { id: 'quality', icon: 'dashboard' }, { id: 'snags', icon: 'camera' }, { id: 'ncr', icon: 'dashboard', keyCard: 'ncr' },
  { id: 'incidents', icon: 'dashboard', keyCard: 'incidents' }, { id: 'permits', icon: 'forms', keyCard: 'permits' }, { id: 'inspections', icon: 'forms', keyCard: 'inspections' },
];

const countKeys = (groups: EntityRelatedGroup[] | undefined, keys: string[]) => (groups ?? []).filter((g) => g.group === 'register' && g.register_key !== null && keys.includes(g.register_key)).reduce((n, g) => n + g.count, 0);

/**
 * The HSE and quality hub of one company: quality failures (flagged from the warning level set in Settings), snags, and counts of the NCR, incident,
 * permit and inspection records linked to it. Read only: numbers come from the performance row and GET /entities/company/{id}/related, which checks the
 * caller's rights and regions itself. Which cards show, which register keys each count card reads and the warning level are set in Settings.
 */
export function HseHub({ party }: { party: string }) {
  const { t } = useTranslation();
  const cfg = useHseHubSettings();
  const perf = useContractorPerformance();
  const rel = useEntityRelated('company', party);
  const row = perf.data?.items.find((r) => r.party_id === party);
  const groups = rel.data;
  const keys = (c: HseKeyCard) => cfg.keys[c] ?? HSE_HUB_SEED.keys[c];
  const dash = '—';
  const count = (c: HseKeyCard, id: string) => <Stat label={t('hseh.linked_records')} value={groups ? countKeys(groups, keys(c)) : dash} testid={`hh-${id}-linked`} />;
  const fail = row?.quality.fail_pct ?? null;
  const body: Record<HseWidget, () => ReactNode> = {
    quality: () => (<>
      <Stat label={t('hseh.quality_fail')} value={fail === null ? dash : `${Math.round(fail)}%`} testid="hh-quality-fail" tone={fail !== null && fail >= cfg.fail_warn_pct ? 'late' : undefined} />
      <p className="text-xs text-mute">{t('hseh.warn_at', { n: cfg.fail_warn_pct })}</p>
    </>),
    snags: () => (<>
      <Stat label={t('hseh.snags_open')} value={row ? `${row.snags.open} / ${row.snags.total}` : dash} testid="hh-snags-open" />
      <Stat label={t('hseh.snags_overdue')} value={row ? row.snags.overdue : dash} testid="hh-snags-overdue" tone={row && row.snags.overdue > 0 ? 'late' : undefined} />
    </>),
    ncr: () => count('ncr', 'ncr'),
    incidents: () => count('incidents', 'incidents'),
    permits: () => count('permits', 'permits'),
    inspections: () => count('inspections', 'inspections'),
  };
  const defs: HubWidgetDef[] = HSE_HUB_DEFINITION.map((d) => ({
    id: d.id, enabled: cfg.widgets[d.id], render: () => <HubWidget ids={HSE_HUB_IDS} id={d.id} icon={d.icon} title={t(`hseh.w_${d.id}`)}>{body[d.id]()}</HubWidget>,
  }));
  return (
    <section className="space-y-2" data-testid="hse-hub">
      <h2 className="text-lg font-bold">{t('hseh.title')}</h2>
      {anyHubWidget(defs) ? <HubGrid defs={defs} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" /> : <p className="text-sm text-mute" data-testid="hh-all-hidden">{t('hseh.all_hidden')}</p>}
    </section>
  );
}
