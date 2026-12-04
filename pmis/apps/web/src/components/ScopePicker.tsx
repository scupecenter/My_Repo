import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/Switch';
import { useCatalogue } from '@/api/admin';
import { Chooser, type ChooserOption } from '@/components/ui/Chooser';

export type Scope = 'all' | string[];
/** "All" or a set of values (regions as numbers, modules as keys). Used by assignment dialogs. The values are picked in the one Chooser; what is chosen and saved is unchanged. */
export function ScopePicker<T extends string | number>({ id, label, options, value, onChange }: { id: string; label: string; options: [T, string][]; value: Scope | T[]; onChange: (v: 'all' | T[]) => void }) {
  const { t } = useTranslation();
  const all = value === 'all', set = new Set(all ? [] : (value as T[]));
  const opts: ChooserOption[] = options.map(([v, l]) => ({ id: String(v), label: l, disabled: all }));
  const byId = new Map<string, T>(options.map(([v]) => [String(v), v]));
  const toggle = (o: ChooserOption) => { const v = byId.get(o.id); if (v === undefined) return; onChange(set.has(v) ? [...set].filter((x) => x !== v) : [...set, v]); };
  return (
    <fieldset data-testid={id}>
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="mt-1 flex items-center gap-1 text-sm"><Switch data-testid={`${id}-all`} checked={all} onChange={(e) => onChange(e.target.checked ? 'all' : [])} label={t('common.all')} /></div>
      <div className="mt-1">
        <Chooser
          testid={`${id}-search`} label={label} placeholder={t('picker.filter')} emptyText={t('picker.none')}
          multiple inline options={opts} selected={opts.filter((o) => { const v = byId.get(o.id); return v !== undefined && set.has(v); })}
          onPick={toggle} onRemove={toggle} optionTestId={(o) => `${id}-${o.id}`} chipTestId={(o) => `${id}-chip-${o.id}`}
        />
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
