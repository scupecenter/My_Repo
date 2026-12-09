import { useTranslation } from 'react-i18next';
import type { UserRef } from '@/api/types';

/**
 * Item 30.5: the one shared person filter. Options are the people of the rows on screen,
 * '' means everyone. Used on the holder workload today; the same component drops into the
 * capacity and crews views when those surfaces land.
 */
export function PersonFilter({ people, value, onChange, id = 'person-filter' }: { people: UserRef[]; value: string; onChange: (v: string) => void; id?: string }) {
  const { t } = useTranslation();
  const seen = new Set<string>();
  const options = people.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  return (
    <select className="input w-auto" aria-label={t('workload.all_people')} data-testid={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('workload.all_people')}</option>
      {options.map((p) => <option key={p.id} value={p.id}>{p.display_name}{p.employee_id ? ` · ${p.employee_id}` : ''}</option>)}
    </select>
  );
}
