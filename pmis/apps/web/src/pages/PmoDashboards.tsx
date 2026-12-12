import { LayoutDashboard } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useCreatePmoDashboard, useMyDashboard, usePmoBoardRead, usePmoDashboards, usePmoPrefs, usePmoTemplates, useSavePmoPrefs, type CrossFilter } from '@/api/pmoDashboards';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const ROLES = ['executive', 'pmo', 'delivery'] as const;

/**
 * PMO dashboard additions (C1-8, migrations 10285-10286): extra templates (program, contracts, finance) to create a
 * dashboard from in one click; one shared cross-filter across the participating boards, synced to the URL and saved
 * per user, with a reset; and a default dashboard per role (executive -> portfolio, PMO -> intelligence,
 * delivery -> project) with the caller's favourite overriding the map. A filter only narrows: it never adds rows,
 * and a board the caller cannot open stays hidden.
 */
export function PmoDashboardsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const templates = usePmoTemplates();
  const mine = useMyDashboard();
  const prefs = usePmoPrefs();
  const boards = usePmoDashboards();
  const [params, setParams] = useSearchParams();
  const [boardKey, setBoardKey] = useState('');
  const [tplKey, setTplKey] = useState('program');
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [scope, setScope] = useState('*');
  const [project, setProject] = useState(params.get('project') ?? '');
  const [program, setProgram] = useState(params.get('program') ?? '');
  const [portfolio, setPortfolio] = useState(params.get('portfolio') ?? '');
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [err, setErr] = useState<string | null>(null);
  const filter: CrossFilter = { ...(project ? { project } : {}), ...(program ? { program } : {}), ...(portfolio ? { portfolio } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const read = usePmoBoardRead(boardKey || mine.data?.board_key || '', filter);
  const create = useCreatePmoDashboard();
  const savePrefs = useSavePmoPrefs();
  const doCreate = () => {
    setErr(null);
    create.mutate({ template_key: tplKey, key: key.trim(), name: name.trim(), scope: scope.trim() || '*' },
      { onSuccess: (d) => { toast(t('pmoDashboards.created')); setBoardKey(d.key); }, onError: (e) => setErr(errText(e, t)) });
  };
  const applyFilter = () => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) next.set(k, String(v));
    setParams(next, { replace: true });
    savePrefs.mutate({ last_filter: filter }, { onSuccess: () => toast(t('pmoDashboards.filter_saved')), onError: (e) => setErr(errText(e, t)) });
  };
  const resetFilter = () => {
    setProject(''); setProgram(''); setPortfolio(''); setFrom(''); setTo('');
    setParams(new URLSearchParams(), { replace: true });
    savePrefs.mutate({ last_filter: {} });
  };
  if (!templates.data || !mine.data || !prefs.data || !boards.data) return <div data-testid="page-pmo-dashboards"><PageHeader title={t('pmoDashboards.title')} subtitle={t('pmoDashboards.subtitle')} /><QueryFallback queries={[templates, mine, prefs, boards]} testid="pmo-dashboards-loading" /></div>;
  const activeKey = boardKey || mine.data.board_key;
  const active = read.data;
  return (
    <div data-testid="page-pmo-dashboards" className="space-y-4">
      <PageHeader title={t('pmoDashboards.title')} subtitle={t('pmoDashboards.subtitle')} />
      <section className="card space-y-2 p-4" aria-label={t('pmoDashboards.mine')}>
        <h2 className="flex items-center gap-2 text-sm font-bold"><LayoutDashboard size={16} aria-hidden /> {t('pmoDashboards.mine')}</h2>
        <p className="text-sm" data-testid="pmo-dashboards-mine">{t('pmoDashboards.my_board', { board: mine.data.board_key, source: t(`pmoDashboards.source_${mine.data.source}`) })}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label>{t('pmoDashboards.role')}
            <select className="input ms-1" value={prefs.data.pmo_role} onChange={(e) => savePrefs.mutate({ pmo_role: e.target.value as (typeof ROLES)[number] })} data-testid="pmo-dashboards-role">
              {ROLES.map((r) => <option key={r} value={r}>{t(`pmoDashboards.role_${r}`)}</option>)}
            </select>
          </label>
          <label>{t('pmoDashboards.favourite')}
            <select className="input ms-1" value={prefs.data.favourite_dashboard ?? ''} onChange={(e) => savePrefs.mutate({ favourite_dashboard: e.target.value })} data-testid="pmo-dashboards-favourite">
              <option value="">{t('pmoDashboards.no_favourite')}</option>
              {['portfolio', 'intelligence', 'project', ...boards.data.map((b) => b.key)].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </label>
        </div>
      </section>
      <section className="card space-y-3 p-4" aria-label={t('pmoDashboards.filter')}>
        <h2 className="text-sm font-bold">{t('pmoDashboards.filter')}</h2>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <label className="block text-sm">{t('pmoDashboards.project')}<input className="input mt-1 w-full" value={project} onChange={(e) => setProject(e.target.value)} data-testid="pmo-dashboards-filter-project" /></label>
          <label className="block text-sm">{t('pmoDashboards.program')}<input className="input mt-1 w-full" value={program} onChange={(e) => setProgram(e.target.value)} data-testid="pmo-dashboards-filter-program" /></label>
          <label className="block text-sm">{t('pmoDashboards.portfolio')}<input className="input mt-1 w-full" value={portfolio} onChange={(e) => setPortfolio(e.target.value)} data-testid="pmo-dashboards-filter-portfolio" /></label>
          <label className="block text-sm">{t('pmoDashboards.from')}<input type="date" className="input mt-1 w-full" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="pmo-dashboards-filter-from" /></label>
          <label className="block text-sm">{t('pmoDashboards.to')}<input type="date" className="input mt-1 w-full" value={to} onChange={(e) => setTo(e.target.value)} data-testid="pmo-dashboards-filter-to" /></label>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn" onClick={applyFilter} data-testid="pmo-dashboards-filter-apply">{t('pmoDashboards.apply')}</button>
          <button type="button" className="btn" onClick={resetFilter} data-testid="pmo-dashboards-filter-reset">{t('pmoDashboards.reset')}</button>
        </div>
        {active && (
          <p className="text-sm" data-testid="pmo-dashboards-board">
            {active.visible
              ? t('pmoDashboards.board_line', { board: active.key, applied: active.filter_applied ? t('pmoDashboards.filter_on') : t('pmoDashboards.filter_off') })
              : t('pmoDashboards.board_hidden', { board: active.key })}
          </p>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-4" aria-label={t('pmoDashboards.templates')}>
          <h2 className="text-sm font-bold">{t('pmoDashboards.templates')}</h2>
          <ul className="space-y-1 text-sm" data-testid="pmo-dashboards-templates">
            {templates.data.templates.map((tpl) => (
              <li key={tpl.key}>{tpl.title_en} — {t(`pmoDashboards.template_${tpl.key}`)} ({tpl.tiles.length} {t('pmoDashboards.tiles')}) {tpl.enabled ? '' : `(${t('pmoDashboards.off')})`}</li>
            ))}
          </ul>
          <label className="block text-sm">{t('pmoDashboards.template')}
            <select className="input mt-1 w-full" value={tplKey} onChange={(e) => setTplKey(e.target.value)} data-testid="pmo-dashboards-template">
              {templates.data.templates.map((tpl) => <option key={tpl.key} value={tpl.key}>{tpl.title_en}</option>)}
            </select>
          </label>
          <label className="block text-sm">{t('pmoDashboards.key')}<input className="input mt-1 w-full" value={key} onChange={(e) => setKey(e.target.value)} data-testid="pmo-dashboards-key" /></label>
          <label className="block text-sm">{t('pmoDashboards.name')}<input className="input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} data-testid="pmo-dashboards-name" /></label>
          <label className="block text-sm">{t('pmoDashboards.scope')}<input className="input mt-1 w-full" value={scope} onChange={(e) => setScope(e.target.value)} data-testid="pmo-dashboards-scope" /></label>
          <button type="button" className="btn" disabled={!key.trim() || !name.trim() || create.isPending} onClick={doCreate} data-testid="pmo-dashboards-create">{t('pmoDashboards.create')}</button>
          {err && <p className="text-sm text-bad" role="alert" data-testid="pmo-dashboards-error">{err}</p>}
        </section>
        <section className="card space-y-2 p-4" aria-label={t('pmoDashboards.mine_list')}>
          <h2 className="text-sm font-bold">{t('pmoDashboards.mine_list')}</h2>
          {boards.data.length === 0 ? <p className="text-sm text-mute" data-testid="pmo-dashboards-none">{t('pmoDashboards.no_boards')}</p> : (
            <ul className="space-y-1 text-sm" data-testid="pmo-dashboards-list">
              {boards.data.map((b) => (
                <li key={b.key}><button type="button" className="text-link" onClick={() => setBoardKey(b.key)} data-testid={`pmo-dashboards-open-${b.key}`}>{b.definition && typeof b.definition === 'object' && 'name' in b.definition ? String(b.definition.name) : b.key}</button> ({b.template_key}, {b.scope})</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-mute">{t('pmoDashboards.open_hint', { board: activeKey })}</p>
        </section>
      </div>
    </div>
  );
}
