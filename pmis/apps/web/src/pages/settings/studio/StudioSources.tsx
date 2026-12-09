import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useTaskSourceRules } from '@/api/taskSourceRules';
import { StudioCard } from './StudioForms';

/**
 * G-C13 (read only): the registers that feed a task. The rules are edited in Settings > Registers > Columns (task source rules) and the Matrix; this card only
 * shows them to whoever edits the task, with a link, so the wiring is not hidden from the workflow editor. A hidden rule (is_active false) is not listed.
 */
export function TaskRegisterSourcesCard({ code }: { code: string }) {
  const { t, i18n } = useTranslation();
  const q = useTaskSourceRules();
  const ar = i18n.language.startsWith('ar');
  const rows = (q.data?.rows ?? []).filter((r) => r.task_code === code && r.is_active);
  const reg = (k: string) => { const r = q.data?.registers.find((x) => x.register_key === k); return (ar && r?.name_ar) || r?.name_en || k; };
  const field = (k: string, c: string) => { const f = q.data?.registers.find((x) => x.register_key === k)?.fields.find((x) => x.code === c); return (ar && f?.label_ar) || f?.label_en || c; };
  return (
    <StudioCard title={t('studio.register_sources')} testid="studio-card-sources">
      {q.isError ? <p className="text-sm text-mute" data-testid="studio-sources-unavailable">{t('studio.register_sources_unavailable')}</p>
        : rows.length === 0 ? <p className="text-sm text-mute" data-testid="studio-sources-none">{t('studio.register_sources_none')}</p>
          : (
            <ul className="space-y-1 text-sm" data-testid="studio-sources-list">
              {rows.map((r) => <li key={`${r.register_key}-${r.task_code}`} data-testid={`studio-source-${r.register_key}`}>{t('studio.register_source_row', { register: reg(r.register_key), field: field(r.register_key, r.date_field) })}</li>)}
            </ul>
          )}
      <Link className="inline-flex min-h-11 items-center text-sm text-link underline" to="/admin/settings/registers/columns" data-testid="studio-sources-link">{t('studio.register_sources_open')}</Link>
    </StudioCard>
  );
}
