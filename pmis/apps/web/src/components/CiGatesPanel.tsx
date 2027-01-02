import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

interface CiGates {
  required_ok: boolean;
  missing_required: string[];
  extra_required: string[];
  first_install_gates: { job: string; workflow: string; reports_on: string }[];
  note: string;
}

/** RUN-02: required contexts and first-install gates on System health. */
export function CiGatesPanel() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['ci-gates'], queryFn: () => api.get<CiGates>('/settings/system-health/ci-gates') });
  const d = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="run02-panel">
      <div><h2 className="font-bold">{t('run02.title')}</h2><p className="text-sm text-mute">{t('run02.note')}</p></div>
      {d && <p className="text-sm">{t('run02.state', { ok: d.required_ok ? t('run02.ok') : t('run02.bad'), gates: d.first_install_gates.length })}</p>}
      {d && (
        <ul className="space-y-1 text-sm">
          {d.first_install_gates.map((g) => <li key={g.job}>{g.job} · {g.workflow} · {g.reports_on}</li>)}
        </ul>
      )}
    </section>
  );
}
