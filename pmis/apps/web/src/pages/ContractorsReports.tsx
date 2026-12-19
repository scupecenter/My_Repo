import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useContractorsCompleteness, useTeamScopeMismatch } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { ContractorPerformance } from './ContractorPerformance';
import { CompanyScoreRanking } from './CompanyScoreRanking';
import { TeamScopeMatch } from './settings/TeamScopeMatch';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { ContractorWatch } from '../components/ContractorWatch';

type Mm = NonNullable<ReturnType<typeof useTeamScopeMismatch>['data']>['items'][number];
const forbidden = (e: unknown) => e instanceof ApiError && e.status === 403;

/**
 * Reports, contractors and team / scope match (contract 0.12.9, P4b). Procurement sees the running orders that no longer match (Q145) and the match
 * table read-only (Q147); Contractors sees the data to complete (Q142, Q110). A section the caller may not read is left out.
 */
export type CompanySection = 'ranking' | 'mismatch' | 'complete' | 'match';
export function ContractorsReports({ section }: { section?: CompanySection } = {}) {
  const { t } = useTranslation();
  const mm = useTeamScopeMismatch(), cc = useContractorsCompleteness();
  const probs = (r: Mm) => r.problems.map((p) => t(`contractorReports.code.${p.code}`)).join(', ');
  const fixes = (r: Mm) => r.problems.filter((p) => p.severity !== 'info').map((p) => t(`contractorReports.fix.${p.code}`)).join(' ');
  const mmCols: StdCol<Mm>[] = [
    { id: 'site', label: t('contractorReports.site'), w: 130, pinned: true, cell: (r) => <Link className="mono underline" to={`/registers/procurement?record=${r.record_id}`}>{r.site_code}</Link>, text: (r) => r.site_code },
    { id: 'scope', label: t('scopeMatch.scope'), w: 140, cell: (r) => r.scope ?? '—', text: (r) => r.scope ?? '' },
    { id: 'team', label: t('contractorReports.team'), w: 150, cell: (r) => r.team?.name ?? '—', text: (r) => r.team?.name ?? '' },
    { id: 'party', label: t('contractorReports.party'), w: 150, cell: (r) => r.party?.name ?? '—', text: (r) => r.party?.name ?? '' },
    { id: 'problems', label: t('contractorReports.problems'), w: 260, multi: true, cell: (r) => (
      <ul className="space-y-1">{r.problems.map((p) => (
        <li key={p.code} data-testid={`cr-problem-${r.site_code}-${p.code}`}>
          <span className={`chip ${p.severity === 'info' ? 'bg-card2' : 'bg-lateBg text-lateInk'}`}>{t(`contractorReports.code.${p.code}`)}</span>
          {p.severity === 'info' && <span className="ms-1 text-xs text-mute">{t('contractorReports.info_only')}</span>}
        </li>))}
      </ul>), text: probs },
    { id: 'action', label: t('contractorReports.action'), w: 260, multi: true, cell: (r) => <span className="text-xs">{r.problems.filter((p) => p.severity !== 'info').map((p) => <p key={p.code}>{t(`contractorReports.fix.${p.code}`)}</p>)}</span>, text: fixes },
  ];
  const show = (k: CompanySection) => !section || section === k;
  return (
    <div className="space-y-4" data-testid="page-contractors-reports">
      {!section && <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-bold">{t('contractorReports.title')}</h1><span className="ms-auto"><ScreenSettingsLink screen="contractor_reports" /></span></div>}

      {show('ranking') && <ContractorWatch />}
      {show('ranking') && <CompanyScoreRanking />}

      {show('ranking') && <ContractorPerformance />}

      {show('mismatch') && !forbidden(mm.error) && (
        <section className="card space-y-2 p-4" data-testid="cr-mismatch">
          <h2 className="font-bold">{t('contractorReports.mismatch')}</h2>
          <p className="text-sm text-mute">{t('contractorReports.mismatch_note')}</p>
          {!mm.data && <QueryFallback queries={[mm]} testid="cr-mismatch-loading" />}
          {mm.data && !mm.data.items.length && <p className="text-sm" data-testid="cr-mismatch-empty">{t('contractorReports.none')}</p>}
          {!!mm.data?.items.length && (
            <StandardTable<Mm> screen="contractor-mismatch" testid="cr-mismatch-table" cols={mmCols} rows={mm.data.items} rowId={(r) => r.record_id} rowTestId={(r) => `cr-mismatch-${r.site_code}`} exportName="team-scope-mismatch" noun="records" />
          )}
        </section>
      )}

      {show('complete') && !forbidden(cc.error) && (
        <section className="card space-y-2 p-4" data-testid="cr-completeness">
          <h2 className="font-bold">{t('contractorReports.completeness')}</h2>
          <p className="text-sm text-mute">{t('contractorReports.completeness_note')}</p>
          {!cc.data && <QueryFallback queries={[cc]} testid="cr-completeness-loading" />}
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
