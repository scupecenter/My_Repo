import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useMe } from '@/api/hooks';
import { useRegisterRecords } from '@/api/registers';
import { useRegions } from '@/api/sites';
import type { SiteTasks, StatusHealth, StatusUpdate } from '@/api/types';
import { useRegionHealth, useStatusOps, useStatusSiteLink, useStatusUpdates, type StatusFilter } from '@/api/x';
import { useListCatalogue } from '@/api/lists';
import { errText, FormDialog } from '@/components/FormDialog';
import { SitePicker } from '@/components/RegisterFields';
import { PageHeader, Toolbar } from '@/components/PageHeader';
import { StatusUpdatePhotos } from '@/components/PhotoField';
import { PersonTag } from '@/components/PersonTag';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { canReassign } from '@/lib/x';

const HEALTH = ['on_track', 'at_risk', 'off_track'] as const;
const TONE: Record<StatusHealth, string> = { on_track: 'bg-openBg text-openInk', at_risk: 'bg-waitBg text-waitInk', off_track: 'bg-lateBg text-lateInk' };

/** Item 12 (0.15.241): the region health board — the current-week health of every visible region, with the "missing update" flag. */
export function RegionHealthBoard() {
  const { t, i18n } = useTranslation();
  const q = useRegionHealth();
  const regions = useRegions();
  const name = (id: number) => { const r = regions.data?.find((x) => x.id === id); return (i18n.language === 'ar' && r?.name_ar) || r?.name_en || String(id); };
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} testid="region-health-error" />;
  if (!q.data) return <LoadingSkeleton testid="region-health-loading" />;
  return (
    <section className="mb-4" aria-label={t('weekly.health_board')} data-testid="region-health-board">
      <h2 className="mb-1 text-sm font-semibold text-mute">{t('weekly.health_board')} · <span className="mono">{q.data.week_start}</span></h2>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {q.data.items.map((r) => (
          <li key={r.region_id} className="card p-3" data-testid={`region-health-${r.region_id}`} data-health={r.health ?? 'missing'}>
            <div className="flex items-center gap-2">
              <b>{name(r.region_id)}</b>
              {r.health
                ? <span className={`chip ${TONE[r.health as StatusHealth]}`} data-testid={`region-health-chip-${r.region_id}`}>{t(`weekly.health_${r.health}`)}</span>
                : <span className="chip bg-waitBg text-waitInk" data-testid={`region-health-chip-${r.region_id}`}>{t('weekly.missing_update')}</span>}
            </div>
            <p className="mt-1 line-clamp-2 text-sm text-mute" data-testid={`region-health-summary-${r.region_id}`}>{r.summary ?? t('weekly.missing_hint')}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Audit B7 (migration 1424): the teams of a status update are the StatusUpdateTeam list (Settings > Registers > Lists). Falls back to the two system teams with their i18n labels until the list loads. */
function useStatusTeams(): { code: string; label: string }[] {
  const { t, i18n } = useTranslation();
  const q = useListCatalogue('StatusUpdateTeam');
  const vals = q.data?.values?.filter((v) => v.is_active) ?? [];
  if (!vals.length) return ['cw', 'te'].map((code) => ({ code, label: t(`weekly.team_${code}`) }));
  return vals.map((v) => ({ code: v.code, label: (i18n.language === 'ar' && v.label_ar) || v.label_en || v.code }));
}

/** Create or edit: a region or a team, how it is going, and a few lines. Edit changes only the health, the summary and the links (the week and the scope stay). A1-18 (0.15.5130): the update may name the site, the task and the issue it is about; the task and the issue are picked from the chosen site. */
function UpdateDialog({ edit, onClose }: { edit: StatusUpdate | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const regions = useRegions();
  const ops = useStatusOps();
  const siteLink = useStatusSiteLink();
  const siteOn = siteLink.data?.enabled === true;
  const [scope, setScope] = useState<'region' | 'team'>(edit?.scope ?? 'region');
  const [region, setRegion] = useState(edit?.region_id ? String(edit.region_id) : '');
  const [team, setTeam] = useState<string>(edit?.team ?? 'cw');
  const teams = useStatusTeams();
  const [health, setHealth] = useState<StatusHealth>(edit?.health ?? 'on_track');
  const [summary, setSummary] = useState(edit?.summary ?? '');
  const [siteSel, setSiteSel] = useState<{ id: string; code: string; region_id: number } | null>(edit?.site ? { id: edit.site.id, code: edit.site.site_code, region_id: 0 } : null);
  const [taskId, setTaskId] = useState(edit?.task?.id ?? '');
  const [issueId, setIssueId] = useState(edit?.issue?.id ?? '');
  const sid = siteSel?.id ?? '';
  const tasksQ = useQuery({ queryKey: ['status-link-tasks', sid], enabled: !!sid, queryFn: () => api.get<SiteTasks>(`/sites/${sid}/tasks`) });
  const taskOpts = tasksQ.data?.stages.flatMap((st) => st.tasks) ?? [];
  const issuesQ = useRegisterRecords('issues', { q: '', region_id: '', state: '', record_type: '', site_id: sid || undefined }, !!sid);
  const issueOpts = (issuesQ.data?.pages.flatMap((p) => p.items) ?? []).map((r) => ({ id: r.entity_id, title: String((r.data as Record<string, unknown>)?.pending_issue ?? r.entity_id) }));
  const busy = ops.post.isPending || ops.edit.isPending;
  const err = ops.post.error ?? ops.edit.error;
  const invalid = !summary.trim() || (!edit && scope === 'region' && !region);
  const done = () => { toast(t(edit ? 'weekly.saved' : 'weekly.posted')); onClose(); };
  const pickSite = (s2: { id: string; code: string; region_id: number } | null) => {
    setSiteSel(s2);
    setTaskId('');
    setIssueId('');
    // a site belongs to one region: a region update names only a site of its own region
    if (!edit && scope === 'region' && s2) setRegion(String(s2.region_id));
  };
  const pickRegion = (r: string) => {
    setRegion(r);
    if (siteSel && r && siteSel.region_id && siteSel.region_id !== Number(r)) { setSiteSel(null); setTaskId(''); setIssueId(''); }
  };
  const submit = () => {
    if (edit) {
      // the links go only when they changed; the server replaces the whole set (an absent link is cleared)
      const linksChanged = siteOn && ((siteSel?.id ?? null) !== (edit.site?.id ?? null) || (taskId || null) !== (edit.task?.id ?? null) || (issueId || null) !== (edit.issue?.id ?? null));
      ops.edit.mutate({ u: edit, health, summary: summary.trim(), ...(linksChanged ? { links: { site_id: siteSel?.id ?? null, task_id: taskId || null, issue_id: issueId || null } } : {}) }, { onSuccess: done });
    } else ops.post.mutate({ scope, health, summary: summary.trim(), ...(region ? { region_id: Number(region) } : {}), ...(scope === 'team' ? { team } : {}), ...(siteOn && siteSel ? { site_id: siteSel.id } : {}), ...(siteOn && taskId ? { task_id: taskId } : {}), ...(siteOn && issueId ? { issue_id: issueId } : {}) }, { onSuccess: done });
  };
  return (
    <FormDialog open onClose={onClose} withReason={false} testid="status-dialog" title={t(edit ? 'weekly.edit_title' : 'weekly.new_title')} submitLabel={t('common.save')} disabled={invalid} busy={busy} onSubmit={submit}
      error={err ? (err.status === 403 ? t('weekly.only_leads') : errText(err, t)) : null}>
      {!edit && (
        <>
          <fieldset><legend className="text-sm font-semibold">{t('weekly.scope')}</legend>
            <div className="mt-1 flex gap-4 text-sm">{(['region', 'team'] as const).map((s) => (
              <label key={s} className="flex items-center gap-2"><input type="radio" name="status-scope" data-testid={`status-scope-${s}`} checked={scope === s} onChange={() => setScope(s)} />{t(`weekly.scope_${s}`)}</label>))}</div>
          </fieldset>
          <label className="block text-sm font-semibold">{t(scope === 'region' ? 'weekly.region' : 'weekly.region_optional')}
            <select className="input mt-1 font-normal" data-testid="status-region" value={region} onChange={(e) => pickRegion(e.target.value)}>
              <option value="">{scope === 'region' ? t('weekly.choose') : t('sites.all_regions')}</option>
              {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(i18n.language === 'ar' && r.name_ar) || r.name_en}</option>)}
            </select>
          </label>
          {scope === 'team' && (
            <label className="block text-sm font-semibold">{t('weekly.team')}
              <select className="input mt-1 font-normal" data-testid="status-team" value={team} onChange={(e) => setTeam(e.target.value)}>
                {teams.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
              </select>
            </label>
          )}
        </>
      )}
      <fieldset><legend className="text-sm font-semibold">{t('weekly.health')}</legend>
        <div className="mt-1 flex flex-wrap gap-3 text-sm">{HEALTH.map((h) => (
          <label key={h} className="flex items-center gap-2"><input type="radio" name="status-health" data-testid={`status-health-${h}`} checked={health === h} onChange={() => setHealth(h)} /><span className={`chip ${TONE[h]}`}>{t(`weekly.health_${h}`)}</span></label>))}</div>
      </fieldset>
      <label className="block text-sm font-semibold">{t('weekly.summary')}
        <textarea className="input mt-1 min-h-28 font-normal" data-testid="status-summary" maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} />
        <span className="text-xs font-normal text-mute">{summary.length} / 4000</span>
      </label>
      {siteOn && (
      <fieldset data-testid="status-links"><legend className="text-sm font-semibold">{t('weekly.links')}</legend>
        <div className="mt-1 space-y-2 text-sm font-normal">
          <div>{t('weekly.link_site')}
            <SitePicker value={siteSel ? { id: siteSel.id, code: siteSel.code } : null} onChange={pickSite} />
          </div>
          {siteSel && (
            <>
              <label className="block">{t('weekly.link_task')}
                <select className="input mt-1 font-normal" data-testid="status-link-task" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
                  <option value="">{t('weekly.link_none')}</option>
                  {taskOpts.map((x) => <option key={x.id} value={x.id}>{x.task_code} · {(i18n.language === 'ar' && x.name_ar) || x.name_en}</option>)}
                </select>
              </label>
              <label className="block">{t('weekly.link_issue')}
                <select className="input mt-1 font-normal" data-testid="status-link-issue" value={issueId} onChange={(e) => setIssueId(e.target.value)}>
                  <option value="">{t('weekly.link_none')}</option>
                  {issueOpts.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                </select>
              </label>
            </>
          )}
        </div>
      </fieldset>
      )}
    </FormDialog>
  );
}

/** X7: the weekly status per region or team. Everyone who can read Sites reads; a lead (the reassign right) writes, and the author edits until the week ends. */
export function StatusUpdates() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const regions = useRegions();
  const [f, setF] = useState<StatusFilter>({ scope: '', region_id: '', team: '', site_id: '' });
  const q = useStatusUpdates(f);
  const siteLink = useStatusSiteLink();
  const siteOn = siteLink.data?.enabled === true;
  const [fsite, setFsite] = useState<{ id: string; code: string; region_id: number } | null>(null);
  const [dialog, setDialog] = useState<null | { edit: StatusUpdate | null }>(null);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const lead = canReassign(me.data);
  const rname = (id: number | null) => { const r = regions.data?.find((x) => x.id === id); return (i18n.language === 'ar' && r?.name_ar) || r?.name_en || t('sites.all_regions'); };
  const teams = useStatusTeams();
  const teamLabel = (code: string) => teams.find((x) => x.code === code)?.label ?? (i18n.exists(`weekly.team_${code}`) ? t(`weekly.team_${code}`) : code);
  const weeks = [...new Set(items.map((i) => i.week_start))];
  return (
    <div data-testid="page-status-updates">
      <PageHeader title={t('weekly.title')} subtitle={t('weekly.subtitle')} />
      <RegionHealthBoard />
      <Toolbar
        filters={<>
          <select className="input w-auto" aria-label={t('weekly.scope')} data-testid="status-filter-scope" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value, team: e.target.value === 'region' ? '' : f.team })}>
            <option value="">{t('weekly.all_scopes')}</option><option value="region">{t('weekly.scope_region')}</option><option value="team">{t('weekly.scope_team')}</option>
          </select>
          <select className="input w-auto" aria-label={t('sites.all_regions')} data-testid="status-filter-region" value={f.region_id} onChange={(e) => setF({ ...f, region_id: e.target.value })}>
            <option value="">{t('sites.all_regions')}</option>{(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(i18n.language === 'ar' && r.name_ar) || r.name_en}</option>)}
          </select>
          {siteOn && (
            <span className="w-56" data-testid="status-filter-site">
              <SitePicker value={fsite} onChange={(s2) => { setFsite(s2); setF({ ...f, site_id: s2?.id ?? '' }); }} />
            </span>
          )}
        </>}
        primary={lead ? <button className="btn btn-primary" data-testid="status-new" onClick={() => setDialog({ edit: null })}><Plus size={16} aria-hidden />{t('weekly.new')}</button> : undefined}
      />
      {q.isLoading ? <LoadingSkeleton testid="status-loading" />
        : q.isError ? <ErrorState onRetry={() => void q.refetch()} testid="status-error" />
        : !items.length ? <EmptyState testid="status-empty" title={t('weekly.empty')} hint={t(lead ? 'weekly.empty_lead' : 'weekly.empty_hint')} />
        : weeks.map((w) => (
          <section key={w} className="mb-4" aria-label={w} data-testid={`status-week-${w}`}>
            <h2 className="mb-1 text-sm font-semibold text-mute"><span className="mono">{w}</span> → <span className="mono">{items.find((i) => i.week_start === w)?.week_end}</span></h2>
            <ul className="space-y-2">
              {items.filter((i) => i.week_start === w).map((u) => (
                <li key={u.id} className="card p-3" data-testid={`status-update-${u.id}`} data-health={u.health}>
                  <div className="flex flex-wrap items-center gap-2">
                    <b>{u.scope === 'region' ? rname(u.region_id) : `${teamLabel(u.team ?? 'cw')} · ${u.region_id ? rname(u.region_id) : t('sites.all_regions')}`}</b>
                    <span className={`chip ${TONE[u.health]}`} data-testid={`status-health-chip-${u.id}`}>{t(`weekly.health_${u.health}`)}</span>
                    <span className="ms-auto text-sm text-mute">{t('weekly.by')} <PersonTag name={u.author.display_name} employeeId={u.author.employee_id} /></span>
                    {u.editable && <button className="btn px-2 py-1 text-xs" data-testid={`status-edit-${u.id}`} onClick={() => setDialog({ edit: u })}><Pencil size={14} aria-hidden />{t('common.edit')}</button>}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm" data-testid={`status-summary-${u.id}`}>{u.summary}</p>
                  {(u.site || u.task || u.issue) && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid={`status-links-${u.id}`}>
                      {u.site && <Link to={`/sites/${u.site.id}`} className="chip bg-openBg text-openInk" data-testid={`status-link-site-${u.id}`}><b className="mono">{u.site.site_code}</b> {(i18n.language === 'ar' && u.site.name_ar) || u.site.name}</Link>}
                      {u.task && <Link to={`/inbox?task=${u.task.id}`} className="chip bg-openBg text-openInk" data-testid={`status-link-task-${u.id}`}><b className="mono">{u.task.task_code}</b> {(i18n.language === 'ar' && u.task.name_ar) || u.task.name_en}</Link>}
                      {u.issue && <Link to={`/registers/issues?record=${u.issue.record_id ?? u.issue.id}`} className="chip bg-waitBg text-waitInk" data-testid={`status-link-issue-${u.id}`}>{u.issue.title}</Link>}
                    </div>
                  )}
                  <div className="mt-2"><StatusUpdatePhotos updateId={u.id} region={u.region_id} /></div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      {q.hasNextPage && <div className="text-center"><button className="btn" data-testid="status-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('inbox.more')}</button></div>}
      {dialog && <UpdateDialog edit={dialog.edit} onClose={() => setDialog(null)} />}
    </div>
  );
}
