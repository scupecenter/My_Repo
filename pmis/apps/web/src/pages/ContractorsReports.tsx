import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useContractorsCompleteness, useTeamScopeMismatch } from '@/api/settings';
import { ContractorPerformance } from './ContractorPerformance';
import { CompanyScoreRanking } from './CompanyScoreRanking';
import { TeamScopeMatch } from './settings/TeamScopeMatch';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { DataTable } from '@/components/DataTable';

const forbidden = (e: unknown) => e instanceof ApiError && e.status === 403;

/**
 * Reports, contractors and team / scope match (contract 0.12.9, P4b). Procurement sees the running orders that no longer match (Q145) and the match
 * table read-only (Q147); Contractors sees the data to complete (Q142, Q110). A section the caller may not read is left out.
 */
export type CompanySection = 'ranking' | 'mismatch' | 'complete' | 'match';
export function ContractorsReports({ section }: { section?: CompanySection } = {}) {
  const { t } = useTranslation();
  const mm = useTeamScopeMismatch(), cc = useContractorsCompleteness();
  const show = (k: CompanySection) => !section || section === k;
  return (
    <div className="space-y-4" data-testid="page-contractors-reports">
      {!section && <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-bold">{t('contractorReports.title')}</h1><span className="ms-auto"><ScreenSettingsLink screen="contractor_reports" /></span></div>}

      {show('ranking') && <CompanyScoreRanking />}

      {show('ranking') && <ContractorPerformance />}

      {show('mismatch') && !forbidden(mm.error) && (
        <section className="card space-y-2 p-4" data-testid="cr-mismatch">
          <h2 className="font-bold">{t('contractorReports.mismatch')}</h2>
          <p className="text-sm text-mute">{t('contractorReports.mismatch_note')}</p>
          {mm.data && !mm.data.items.length && <p className="text-sm" data-testid="cr-mismatch-empty">{t('contractorReports.none')}</p>}
          {!!mm.data?.items.length && (
            <div className="overflow-x-auto">
              <DataTable
  headClass="text-mute"
  rows={mm.data.items}
  rowKey={(r) => r.record_id}
  rowClass="border-t border-line align-top"
  rowTestId={(r) => `cr-mismatch-${r.site_code}`}
  thClass="p-2 text-start"
  cols={[
    { id: 'c0', head: t('contractorReports.site'), cell: (r) => <Link className="mono underline" to={`/registers/procurement?record=${r.record_id}`}>{r.site_code}</Link> },
    { id: 'c1', head: t('scopeMatch.scope'), cell: (r) => r.scope ?? '—' },
    { id: 'c2', head: t('contractorReports.team'), cell: (r) => r.team?.name ?? '—' },
    { id: 'c3', head: t('contractorReports.party'), cell: (r) => r.party?.name ?? '—' },
    { id: 'c4', head: t('contractorReports.problems'), cell: (r) => (
<ul className="space-y-1">{r.problems.map((p) => (
                          <li key={p.code} data-testid={`cr-problem-${r.site_code}-${p.code}`}>
                            <span className={`chip ${p.severity === 'info' ? 'bg-card2' : 'bg-lateBg text-lateInk'}`}>{t(`contractorReports.code.${p.code}`)}</span>
                            {p.severity === 'info' && <span className="ms-1 text-xs text-mute">{t('contractorReports.info_only')}</span>}
                          </li>))}
                        </ul>
) },
    { id: 'c5', head: t('contractorReports.action'), td: 'text-xs', cell: (r) => r.problems.filter((p) => p.severity !== 'info').map((p) => <p key={p.code}>{t(`contractorReports.fix.${p.code}`)}</p>) },
  ]}
/>
            </div>
          )}
        </section>
      )}

      {show('complete') && !forbidden(cc.error) && (
        <section className="card space-y-2 p-4" data-testid="cr-completeness">
          <h2 className="font-bold">{t('contractorReports.completeness')}</h2>
          <p className="text-sm text-mute">{t('contractorReports.completeness_note')}</p>
          {cc.data && (
            <ul className="space-y-1 text-sm">
              {cc.data.teams.map((x) => <li key={x.team_id} data-testid={`cr-team-${x.name}`}><b>{x.name}</b> ({x.party.name}): {x.issues.map((i) => t(`contractorReports.code.${i}`)).join(', ')}</li>)}
              {cc.data.parties.map((x) => <li key={x.party_id} data-testid={`cr-party-${x.name}`}><b>{x.name}</b>: {x.issues.map((i) => t(`contractorReports.code.${i}`)).join(', ')}</li>)}
              {cc.data.contracts.map((x) => <li key={x.contract_id} data-testid={`cr-contract-${x.contract_ref ?? x.contract_id}`}><b>{x.contract_ref ?? '—'}</b> ({x.party.name}): {x.issues.map((i) => t(`contractorReports.code.${i}`)).join(', ')}</li>)}
              {!cc.data.teams.length && !cc.data.parties.length && !cc.data.contracts.length && <li>{t('contractorReports.none')}</li>}
            </ul>
          )}
        </section>
      )}

      {show('match') && <TeamScopeMatch readOnly />}
    </div>
  );
}
