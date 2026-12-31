import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMethodologyEffective } from '@/api/methodology';

/** DOM-35: the project's delivery methodology as a badge in project
 * lists, linking to the project's delivery (agile) page. The value is
 * the effective methodology from the real methodology door; while it
 * loads, or when the caller cannot read it, no badge is invented. */
export function MethodologyBadge({ projectId, testid }: { projectId: string; testid: string }) {
  const { t } = useTranslation();
  const q = useMethodologyEffective(projectId);
  if (!q.data) return null;
  const methodology = q.data.delivery_methodology;
  return (
    <Link
      className="chip text-accent hover:underline"
      to={`/projects/${projectId}/agile`}
      data-testid={testid}
      data-methodology={methodology}
      aria-label={t('methodology.badge_open')}
    >
      {t(`methodology.${methodology}`)}
    </Link>
  );
}
