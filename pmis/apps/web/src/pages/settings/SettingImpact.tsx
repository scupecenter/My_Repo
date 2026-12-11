import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useGroupValues, useSettingWhereUsed } from '@/api/settingsLiveValues';

/**
 * C2-7: the impact text under the high-impact rows of one settings section, and the "where used" of one PMO
 * setting. The text lives with the setting's definition on the server (GET /settings/group-values carries the
 * impacts; GET /settings/:key/where-used carries the projects and gates), never as free text in the UI.
 */
export function SectionImpacts({ tab, section }: { tab: string; section: string }) {
  const { t, i18n } = useTranslation();
  const values = useGroupValues([tab]);
  const id = section ? `${tab}/${section}` : tab;
  const rows = (values.data?.impacts ?? []).filter((r) => r.section === id);
  if (!rows.length) return null;
  const ar = i18n.language.startsWith('ar');
  return (
    <div className="mb-3 space-y-2 rounded-md border border-line p-2 text-sm" data-testid={`section-impacts-${id.replace('/', '-')}`}>
      <h3 className="font-semibold">{t('settings.impact_title')}</h3>
      {rows.map((r) => (
        <p key={r.key} className="text-mute" data-testid={`impact-${r.key.replace('/', '-')}`}>
          <span className="font-semibold text-inherit">{ar ? r.affects_ar : r.affects_en}</span>
          {' — '}
          {ar ? r.ar : r.en}
          {' '}
          <span className="text-xs">({ar ? r.effective_ar : r.effective_en})</span>
        </p>
      ))}
    </div>
  );
}

/** "Where used" for one PMO setting: the projects it affects (inherited or overridden) and the gates it feeds. */
export function PmoWhereUsed({ settingKey }: { settingKey: string }) {
  const { t, i18n } = useTranslation();
  const q = useSettingWhereUsed(settingKey);
  const ar = i18n.language.startsWith('ar');
  if (q.isPending) return <p className="text-xs text-mute">{t('common.loading')}</p>;
  if (!q.data) return null;
  const d = q.data;
  return (
    <div className="mb-3 space-y-2 rounded-md border border-line p-2 text-sm" data-testid={`pmo-where-used-${settingKey.replace('.', '-')}`}>
      <h3 className="font-semibold">{t('settingsUse.title')}</h3>
      {d.impact && <p className="text-mute">{ar ? d.impact.ar : d.impact.en}</p>}
      {d.projects_note && <p className="text-xs text-mute">{ar ? d.projects_note.ar : d.projects_note.en}</p>}
      {d.projects.items.length > 0 ? (
        <ul className="space-y-1">
          {d.projects.items.map((p) => (
            <li key={p.project} data-testid={`where-used-project-${p.project}`}>
              <Link to={p.to} className="hover:underline">{p.project}</Link>
              {' — '}
              {p.overridden ? t('settingsLive.overridden') : t('settingsLive.inherited')}
              {p.scope ? ` (${p.scope})` : ''}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-mute">{t('settingsLive.no_project_overrides')}</p>
      )}
      {d.projects.total > d.projects.items.length && (
        <p className="text-xs text-mute">{t('settingsLive.more_projects', { count: d.projects.total - d.projects.items.length })}</p>
      )}
      {d.gates.length > 0 && (
        <p className="text-xs text-mute">
          {t('settingsLive.gates')}: {d.gates.map((g) => (ar ? g.ar : g.en)).join('، ')}
        </p>
      )}
    </div>
  );
}
