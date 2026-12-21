import { useTranslation } from 'react-i18next';
import { Assignments } from '../Assignments';

/**
 * Settings > Security > Project authority (12312): the explicit Settings home of an
 * assignment's project scope. It reuses the Assignments screen and its one data path
 * (bulk-update through useEditAssignments, audited server-side with before/after);
 * there is no second route to the data. The server refuses a non-admin (403) and an
 * 'all' scope without explicit portfolio membership, whatever this screen shows.
 */
export function ProjectAuthoritySettings() {
  const { t } = useTranslation();
  return (
    <section data-testid="settings-project-authority">
      <h2 className="mb-1 text-lg font-bold">{t('settings.section_security_project-authority')}</h2>
      <p className="mb-4 text-sm text-mute">{t('assign.projects_hint')}</p>
      <Assignments />
    </section>
  );
}
