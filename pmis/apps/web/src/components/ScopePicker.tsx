import { useTranslation } from 'react-i18next';
import { useCatalogue } from '@/api/admin';
import { PlainInput } from '@/components/fieldTypeLibrary';

export type Scope = 'all' | string[];
/** "All" or a set of values (regions as numbers, modules as keys). Used by assignment dialogs. */
export function ScopePicker<T extends string | number>({ id, label, options, value, onChange }: { id: string; label: string; options: [T, string][]; value: Scope | T[]; onChange: (v: 'all' | T[]) => void }) {
  const { t } = useTranslation();
  const all = value === 'all', set = new Set(all ? [] : (value as T[]));
  return (
    <fieldset data-testid={id}>
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm">
        <label className="flex items-center gap-1"><PlainInput type="yes_no" code="field" value={(all) ? 'true' : ''} onChange={(nv) => onChange((nv === 'true') ? 'all' : [])} extra={{ testid: `${id}-all` }} />{t('common.all')}</label>
        {options.map(([v, l]) => (
          <label key={String(v)} className="flex items-center gap-1">
            <PlainInput type="yes_no" code="field" value={(all || set.has(v)) ? 'true' : ''} onChange={(nv) => onChange((nv === 'true') ? [...set, v] : [...set].filter((x) => x !== v))} disabled={all} extra={{ testid: `${id}-${v}` }} />{l}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const MODULES = ['sites', 'approvals', 'my_work', 'dashboard', 'procurement', 'warehouse', 'quality', 'issues', 'risks', 'reports'];

/** Module choices for assignments and role defaults: the top-level modules of the server catalogue, named from the locale file when it has the key. */
export function useModuleOptions(): [string, string][] {
  const { t, i18n } = useTranslation();
  const cat = useCatalogue();
  const list: { key: string; name_en: string; name_ar?: string }[] = cat.data?.modules ?? MODULES.map((key) => ({ key, name_en: key }));
  return list.map((m): [string, string] => [m.key, i18n.exists(`module.${m.key}`) ? t(`module.${m.key}`) : (i18n.language === 'ar' && m.name_ar) || m.name_en]);
}
