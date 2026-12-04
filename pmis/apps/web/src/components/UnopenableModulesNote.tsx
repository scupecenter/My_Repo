import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useUnopenableModules } from '@/api/admin';

/** N-045: a neutral note on the roles and profiles pages when a module has no profile with View. It grants nothing: View is added by hand in the profile editor. */
export function UnopenableModulesNote() {
  const { t } = useTranslation();
  const q = useUnopenableModules();
  const items = q.data ?? [];
  if (items.length === 0) return null;
  return (
    <aside role="status" className="chip mb-4 block bg-openBg text-openInk" data-testid="unopenable-modules" data-count={items.length}>
      <p className="font-semibold">{t('unopenable.title', { n: items.length })}</p>
      <ul className="list-disc ps-5">{items.map((m) => (
        <li key={m.module_key} data-testid={`unopenable-${m.module_key}`}>
          {m.name_en}
          {m.suggested_profile && <> : {t('unopenable.suggest', { name: m.suggested_profile.name_en })} <Link className="underline" to="/admin/profiles">{t('unopenable.open')}</Link></>}
        </li>
      ))}</ul>
    </aside>
  );
}
