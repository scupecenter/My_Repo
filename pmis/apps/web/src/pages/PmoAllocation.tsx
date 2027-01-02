import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, ApiError, downloadFile } from '@/api/client';
import { useCapacitySettings, usePmoAllocConflicts, usePmoAllocations, usePmoAllocationSettings, usePmoAllocSimulations, usePmoWorkforce, usePmoReprioritization, useSetPmoAllocationSettings, useSetPmoWorkforceSettings, useSetPmoReprioritizationSettings } from '@/api/settings';
import { useRegions } from '@/api/sites';
import type { PmoAllocation, PmoAllocationReallocationPreview, PmoAllocationSimulationResult, PmoAllocationSkills, PmoReprioritizationItemInput, PmoReprioritizationProposal } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

const TONE: Record<string, string> = { requested: 'bg-waitBg text-waitInk', committed: 'bg-openBg text-openInk', released: 'bg-card2 text-mute', cancelled: 'bg-card2 text-mute', over: 'bg-lateBg text-lateInk', tight: 'bg-waitBg text-waitInk', ok: 'bg-openBg text-openInk' };

/**
 * PMO allocation (migration 9669, contract 0.15.9669): dated allocations of people to sites, by hours or by percentages, with skills
 * from the capacity plan. A request is committed by a lead who did not request it; a commit is refused while any week is over-allocated,
 * so the conflict is resolved first (move the dates, reduce the hours or percentage, or reassign the person). The simulation runs
 * proposed allocations against the committed ones and never writes, and it is never applied before approval.
 */
import { PmoQualificationWaivers } from '@/components/PmoQualificationWaivers';

export function PmoAllocation() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [region, setRegion] = useState('');
  const [status, setStatus] = useState('');
  const regions = useRegions();
  const list = usePmoAllocations(region, status);
  const conflicts = usePmoAllocConflicts(region);
  const settings = usePmoAllocationSettings();
  const capset = useCapacitySettings();
  const sims = usePmoAllocSimulations();
  const setSettings = useSetPmoAllocationSettings();
  const qualGaps = useQuery({ queryKey: ['pmo-alloc-qualification-gaps'],
    queryFn: () => api.get<{ gaps: { person_id: string | null; person_name: string | null; skill_code: string; status: string; renewal_due: string | null; alternatives: { person_name: string | null }[] }[] }>('/pmo/allocations/qualification-gaps') });
  const [reason, setReason] = useState('');
  const [resolveId, setResolveId] = useState<string | null>(null);
  const [resolveAction, setResolveAction] = useState<'move' | 'reduce' | 'reassign'>('move');
  const [rStart, setRStart] = useState('');
  const [rEnd, setREnd] = useState('');
  const [rHours, setRHours] = useState('');
  const [rPct, setRPct] = useState('');
  const [rPerson, setRPerson] = useState('');
  const [fSite, setFSite] = useState('');
  const [fPerson, setFPerson] = useState('');
  const [fPersonId, setFPersonId] = useState('');
  const [qual, setQual] = useState<PmoAllocationSkills | null>(null);
  const [gaps, setGaps] = useState<{ rows: { person_id: string; person_name: string | null; skill_code: string; status: string; valid_until: string | null }[]; report: { total: number; gaps: unknown[]; expiring_soon: unknown[]; waived: number } } | null>(null);
  const [wFrom, setWFrom] = useState('');
  const [wUntil, setWUntil] = useState('');
  const [wReason, setWReason] = useState('');
  const [wAuthority, setWAuthority] = useState('steering_board');
  const [fSkill, setFSkill] = useState('');
  const [fMode, setFMode] = useState<'hours' | 'percentages'>('hours');
  const [fHours, setFHours] = useState('40');
  const [fPct, setFPct] = useState('50');
  const [fStart, setFStart] = useState('');
  const [fEnd, setFEnd] = useState('');
  const [sim, setSim] = useState<PmoAllocationSimulationResult | null>(null);
  const [simName, setSimName] = useState('');
  const [setOpen, setSetOpen] = useState(false);
  const [draft, setDraft] = useState<{ default_weekly_hours: number; over_allocation_pct: number; request_ttl_days: number; simulation_weeks: number; notify_decisions: boolean; reallocation_enabled: boolean; reallocation_go_live_weight: number; reallocation_capacity_weight: number; reallocation_min_score: number; reallocation_horizon_weeks: number } | null>(null);
  const [fGoLive, setFGoLive] = useState('');
  const [preview, setPreview] = useState<PmoAllocationReallocationPreview | null>(null);
  const lang = i18n.language;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['pmo-allocations'] });
    void qc.invalidateQueries({ queryKey: ['pmo-alloc-conflicts'] });
    void qc.invalidateQueries({ queryKey: ['pmo-alloc-simulations'] });
  };
  if (!list.data || !conflicts.data || !settings.data || !capset.data) {
    return <QueryFallback queries={[list, conflicts, settings, capset]} testid="pmoalloc-loading" />;
  }
  const cur = settings.data;
  const skills = capset.data.skills;
  const effDraft = draft ?? { default_weekly_hours: cur.default_weekly_hours, over_allocation_pct: cur.over_allocation_pct, request_ttl_days: cur.request_ttl_days, simulation_weeks: cur.simulation_weeks, notify_decisions: cur.notify_decisions, reallocation_enabled: cur.reallocation_enabled, reallocation_go_live_weight: cur.reallocation_go_live_weight, reallocation_capacity_weight: cur.reallocation_capacity_weight, reallocation_min_score: cur.reallocation_min_score, reallocation_horizon_weeks: cur.reallocation_horizon_weeks };
  const decide = async (a: PmoAllocation, action: 'commit' | 'release' | 'cancel') => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    try {
      const r = await api.post<{ qualification_warning?: boolean; qualification?: { status: string } }>(`/pmo/allocations/${a.id}/${action}`, { body: { version: a.version, reason: reason.trim() } });
      toast(r.qualification_warning
        ? t('pmo_allocation.qual_warning', { status: t(`pmo_allocation.qual_status_${r.qualification?.status ?? 'missing'}`) })
        : t('pmo_allocation.decided'));
      refresh();
    } catch (e) { toast(errText(e, t)); }
  };
  const resolve = async (a: PmoAllocation) => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    const body: Record<string, unknown> = { version: a.version, action: resolveAction, reason: reason.trim() };
    if (resolveAction === 'move') { body.start_date = rStart || null; body.end_date = rEnd || null; }
    if (resolveAction === 'reduce') { body.hours = a.mode === 'hours' ? Number(rHours) : null; body.pct = a.mode === 'percentages' ? Number(rPct) : null; }
    if (resolveAction === 'reassign') { body.person_id = /^[0-9a-fA-F-]{36}$/.test(rPerson.trim()) ? rPerson.trim() : null; body.person_name = body.person_id ? null : rPerson.trim() || null; }
    try {
      await api.post(`/pmo/allocations/${a.id}/resolve`, { body });
      toast(t('pmo_allocation.decided'));
      setResolveId(null);
      refresh();
    } catch (e) { toast(errText(e, t)); }
  };
  const request = async () => {
    try {
      const r = await api.post<{ would_conflict: unknown[]; qualification_warning?: boolean; qualification?: { status: string } }>('/pmo/allocations', { body: {
        site_id: fSite.trim(), person_id: fPersonId.trim() || null, person_name: fPerson.trim() || null, skill_code: fSkill,
        mode: fMode, hours: fMode === 'hours' ? Number(fHours) : null, pct: fMode === 'percentages' ? Number(fPct) : null,
        start_date: fStart || null, end_date: fEnd || null,
      } });
      toast(r.qualification_warning
        ? t('pmo_allocation.qual_warning', { status: t(`pmo_allocation.qual_status_${r.qualification?.status ?? 'missing'}`) })
        : r.would_conflict.length ? t('pmo_allocation.requested_conflict') : t('pmo_allocation.requested'));
      refresh();
    } catch (e) { toast(errText(e, t)); }
  };
  const runSim = async () => {
    try {
      const r = await api.post<PmoAllocationSimulationResult>('/pmo/allocations/simulate', { body: {
        region_id: region ? Number(region) : null,
        proposals: [{ site_id: fSite.trim(), person_id: null, person_name: fPerson.trim() || null, skill_code: fSkill, mode: fMode, hours: fMode === 'hours' ? Number(fHours) : null, pct: fMode === 'percentages' ? Number(fPct) : null, start_date: fStart || null, end_date: fEnd || null }],
      } });
      setSim(r);
    } catch (e) { toast(errText(e, t)); }
  };
  const runPreview = async () => {
    try {
      const r = await api.post<PmoAllocationReallocationPreview>('/pmo/allocations/reallocation-preview', { body: {
        region_id: region ? Number(region) : null,
        candidates: [{ site_id: fSite.trim(), person_id: null, person_name: fPerson.trim() || null, skill_code: fSkill, mode: fMode, hours: fMode === 'hours' ? Number(fHours) : null, pct: fMode === 'percentages' ? Number(fPct) : null, start_date: fStart || null, end_date: fEnd || null, go_live_date: fGoLive || fEnd || null }],
      } });
      setPreview(r);
    } catch (e) { toast(errText(e, t)); }
  };
  const saveSim = async () => {
    if (!simName.trim()) { toast(t('pmo_allocation.sim_name_required')); return; }
    try {
      await api.post('/pmo/allocation-simulations', { body: {
        name: simName.trim(), region_id: region ? Number(region) : null,
        proposals: [{ site_id: fSite.trim(), person_id: null, person_name: fPerson.trim() || null, skill_code: fSkill, mode: fMode, hours: fMode === 'hours' ? Number(fHours) : null, pct: fMode === 'percentages' ? Number(fPct) : null, start_date: fStart || null, end_date: fEnd || null }],
      } });
      toast(t('pmo_allocation.sim_saved'));
      setSimName('');
      refresh();
    } catch (e) { toast(errText(e, t)); }
  };
  const checkQualification = async () => {
    try {
      const r = await api.get<PmoAllocationSkills>(`/pmo/allocations/skills/${fPersonId.trim()}/${fSkill}`, {
        query: { start_date: fStart || undefined, end_date: fEnd || undefined },
      });
      setQual(r);
    } catch (e) { toast(errText(e, t)); }
  };
  const loadGaps = async () => {
    try {
      setGaps(await api.get('/pmo/allocations/qualification-gaps', { query: { end_date: fEnd || undefined } }));
    } catch (e) { toast(errText(e, t)); }
  };
  const approveWaiver = async () => {
    try {
      await api.post('/pmo/allocations/qualification-waivers', { body: {
        person_id: fPersonId.trim(), skill_code: fSkill, authority: wAuthority,
        valid_from: wFrom || null, valid_until: wUntil || null, reason: wReason.trim(),
      } });
      toast(t('pmo_allocation.qual_waiver_saved'));
      void checkQualification();
    } catch (e) { toast(errText(e, t)); }
  };
  const saveSettings = (why: string) => setSettings.mutate({ version: cur.version, default_mode: cur.default_mode, default_weekly_hours: effDraft.default_weekly_hours, over_allocation_pct: effDraft.over_allocation_pct, request_ttl_days: effDraft.request_ttl_days, simulation_weeks: effDraft.simulation_weeks, notify_decisions: effDraft.notify_decisions, reallocation_enabled: effDraft.reallocation_enabled, reallocation_go_live_weight: effDraft.reallocation_go_live_weight, reallocation_capacity_weight: effDraft.reallocation_capacity_weight, reallocation_min_score: effDraft.reallocation_min_score, reallocation_horizon_weeks: effDraft.reallocation_horizon_weeks, reason: why }, { onSuccess: () => { toast(t('settings.audited')); setSetOpen(false); setDraft(null); } });
  const body = () => {
    if (list.isError || conflicts.isError) {
      if ((list.error ?? conflicts.error) instanceof ApiError && ((list.error ?? conflicts.error) as ApiError).status === 403) return <NoPermission testid="pmoalloc-forbidden" />;
      return <ErrorState onRetry={() => void list.refetch()} testid="pmoalloc-error" />;
    }
    if (!list.data.items.length) return <EmptyState title={t('pmo_allocation.empty')} hint={t('pmo_allocation.empty_hint')} testid="pmoalloc-empty" />;
    return (
      <div className="space-y-2 text-sm" role="table" aria-label={t('pmo_allocation.title')}>
        <div className="grid grid-cols-6 gap-2 font-semibold" role="row"><span className="p-1">{t('pmo_allocation.person')}</span><span className="p-1">{t('pmo_allocation.skill')}</span><span className="p-1">{t('pmo_allocation.dates')}</span><span className="p-1">{t('pmo_allocation.amount')}</span><span className="p-1">{t('pmo_allocation.status')}</span><span className="p-1">{t('pmo_allocation.actions')}</span></div>
          {list.data.items.map((a) => (
            <div key={a.id} data-testid={`pmoalloc-row-${a.id}`} className="grid grid-cols-6 items-start gap-2" role="row">
              <span className="p-1">{a.person_name ?? a.person_id}</span>
              <span className="p-1">{a.skill_name ?? a.skill_code}</span>
              <span className="p-1">{a.start_date} – {a.end_date}</span>
              <span className="p-1">{a.mode === 'hours' ? t('pmo_allocation.hours_n', { n: a.hours }) : t('pmo_allocation.pct_n', { n: a.pct })}</span>
              <span className="p-1"><span className={`chip ${TONE[a.status] ?? ''}`}>{t(`pmo_allocation.status_${a.status}`)}</span>{a.expired && <span className="chip bg-lateBg text-lateInk">{t('pmo_allocation.expired')}</span>}</span>
              <span className="p-1">
                <span className="flex flex-wrap gap-1">
                  {a.status === 'requested' && <button type="button" className="btn" data-testid={`pmoalloc-commit-${a.id}`} onClick={() => void decide(a, 'commit')}>{t('pmo_allocation.commit')}</button>}
                  {a.status === 'requested' && <button type="button" className="btn" data-testid={`pmoalloc-cancel-${a.id}`} onClick={() => void decide(a, 'cancel')}>{t('pmo_allocation.cancel')}</button>}
                  {a.status === 'committed' && <button type="button" className="btn" data-testid={`pmoalloc-release-${a.id}`} onClick={() => void decide(a, 'release')}>{t('pmo_allocation.release')}</button>}
                  {(a.status === 'requested' || a.status === 'committed') && <button type="button" className="btn" data-testid={`pmoalloc-resolve-${a.id}`} onClick={() => setResolveId(a.id)}>{t('pmo_allocation.resolve')}</button>}
                </span>
                {resolveId === a.id && (
                  <span className="mt-2 flex flex-wrap items-end gap-2" data-testid={`pmoalloc-resolve-form-${a.id}`}>
                    <label className="text-xs font-semibold text-mute">{t('pmo_allocation.resolve_action')}
                      <Select className="input mt-1" data-testid={`pmoalloc-resolve-action-${a.id}`} value={resolveAction} onChange={(e) => setResolveAction(e.target.value as 'move' | 'reduce' | 'reassign')}>
                        <option value="move">{t('pmo_allocation.resolve_move')}</option>
                        <option value="reduce">{t('pmo_allocation.resolve_reduce')}</option>
                        <option value="reassign">{t('pmo_allocation.resolve_reassign')}</option>
                      </Select>
                    </label>
                    {resolveAction === 'move' && (<>
                      <label className="text-xs font-semibold text-mute">{t('pmo_allocation.start')}<input type="date" className="input mt-1" data-testid={`pmoalloc-resolve-start-${a.id}`} value={rStart} onChange={(e) => setRStart(e.target.value)} /></label>
                      <label className="text-xs font-semibold text-mute">{t('pmo_allocation.end')}<input type="date" className="input mt-1" data-testid={`pmoalloc-resolve-end-${a.id}`} value={rEnd} onChange={(e) => setREnd(e.target.value)} /></label>
                    </>)}
                    {resolveAction === 'reduce' && (a.mode === 'hours'
                      ? <label className="text-xs font-semibold text-mute">{t('pmo_allocation.hours')}<input type="number" min={1} className="input mt-1" data-testid={`pmoalloc-resolve-hours-${a.id}`} value={rHours} onChange={(e) => setRHours(e.target.value)} /></label>
                      : <label className="text-xs font-semibold text-mute">{t('pmo_allocation.pct')}<input type="number" min={1} max={100} className="input mt-1" data-testid={`pmoalloc-resolve-pct-${a.id}`} value={rPct} onChange={(e) => setRPct(e.target.value)} /></label>)}
                    {resolveAction === 'reassign' && <label className="text-xs font-semibold text-mute">{t('pmo_allocation.person')}<input className="input mt-1" data-testid={`pmoalloc-resolve-person-${a.id}`} value={rPerson} onChange={(e) => setRPerson(e.target.value)} /></label>}
                    <button type="button" className="btn" data-testid={`pmoalloc-resolve-apply-${a.id}`} onClick={() => void resolve(a)}>{t('pmo_allocation.apply')}</button>
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
    );
  };
  return (
    <div className="space-y-4" data-testid="page-pmo-allocation">
      <PmoQualificationWaivers />
      <div>
        <h1 className="text-lg font-bold">{t('pmo_allocation.title')}</h1>
        <p className="text-sm text-mute">{t('pmo_allocation.subtitle')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Select className="input" aria-label={t('pmo_allocation.region')} data-testid="pmoalloc-region" value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">{t('pmo_allocation.all_regions')}</option>
          {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(lang === 'ar' && r.name_ar) || r.name_en}</option>)}
        </Select>
        <Select className="input" aria-label={t('pmo_allocation.status')} data-testid="pmoalloc-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('pmo_allocation.all_statuses')}</option>
          {(['requested', 'committed', 'released', 'cancelled'] as const).map((s) => <option key={s} value={s}>{t(`pmo_allocation.status_${s}`)}</option>)}
        </Select>
        <label className="flex items-center gap-1 text-xs font-semibold text-mute">{t('pmo_allocation.reason')}
          <input className="input" data-testid="pmoalloc-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      {conflicts.data.items.length > 0 && (
        <section className="card space-y-2 p-3" data-testid="pmoalloc-conflicts">
          <h2 className="font-bold">{t('pmo_allocation.conflicts')}</h2>
          {conflicts.data.items.map((c) => (
            <p key={`${c.person_id ?? c.person_name}-${c.week}`} className="text-sm" data-testid={`pmoalloc-conflict-${c.person_id ?? 'name'}-${c.week}`}>
              <span className={`chip ${TONE.over}`}>{c.load_pct}%</span> {c.person_name} · {c.week} · {t('pmo_allocation.load', { allocated: c.allocated_hours, capacity: c.capacity_hours })}
            </p>
          ))}
        </section>
      )}
      <section className="card overflow-x-auto p-3">
        {list.isLoading ? <LoadingSkeleton testid="pmoalloc-loading" /> : body()}
      </section>
      <section className="card space-y-2 p-3" data-testid="pmoalloc-qualification-gaps">
        <h2 className="font-bold">{t('pmo_allocation.qualification_gaps_title')}</h2>
        {(qualGaps.data?.gaps ?? []).filter((g) => !fSkill || g.skill_code === fSkill).length === 0
          ? <p className="text-sm text-mute">{t('pmo_allocation.qualification_gaps_none')}</p>
          : (qualGaps.data?.gaps ?? []).filter((g) => !fSkill || g.skill_code === fSkill).map((g) => (
            <p key={`${g.person_id ?? g.person_name}-${g.skill_code}-${g.status}`} className="text-sm" role="alert"
              data-testid={`pmoalloc-qual-gap-${g.person_id ?? 'name'}-${g.skill_code}`}>
              <span className={`chip ${TONE.over}`}>{g.status}</span>{' '}
              {t('pmo_allocation.qualification_gap_row', { person: g.person_name ?? g.person_id ?? '', skill: g.skill_code, status: g.status })}
              {g.renewal_due ? ` · ${t('pmo_allocation.qualification_renewal', { date: g.renewal_due })}` : ''}
              {g.alternatives.length ? ` · ${t('pmo_allocation.qualification_alternatives', { names: g.alternatives.map((a) => a.person_name ?? '').join(', ') })}` : ''}
            </p>
          ))}
      </section>
      <section className="card space-y-3 p-3" data-testid="pmoalloc-request">
        <h2 className="font-bold">{t('pmo_allocation.request_title')}</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.site_id')}<input className="input mt-1 w-full" dir="ltr" data-testid="pmoalloc-req-site" value={fSite} onChange={(e) => setFSite(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.person')}<input className="input mt-1 w-full" data-testid="pmoalloc-req-person" value={fPerson} onChange={(e) => setFPerson(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.person_id')}<input className="input mt-1 w-full" dir="ltr" data-testid="pmoalloc-req-person-id" value={fPersonId} onChange={(e) => setFPersonId(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.skill')}
            <Select className="input mt-1 w-full" data-testid="pmoalloc-req-skill" value={fSkill} onChange={(e) => setFSkill(e.target.value)}>
              <option value="">{t('pmo_allocation.choose_skill')}</option>
              {skills.map((s) => <option key={s.code} value={s.code}>{(lang === 'ar' && s.name_ar) || s.name_en}</option>)}
            </Select>
          </label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.mode')}
            <Select className="input mt-1 w-full" data-testid="pmoalloc-req-mode" value={fMode} onChange={(e) => setFMode(e.target.value as 'hours' | 'percentages')}>
              <option value="hours">{t('pmo_allocation.mode_hours')}</option>
              <option value="percentages">{t('pmo_allocation.mode_percentages')}</option>
            </Select>
          </label>
          {fMode === 'hours'
            ? <label className="text-xs font-semibold text-mute">{t('pmo_allocation.hours')}<input type="number" min={1} className="input mt-1 w-full" data-testid="pmoalloc-req-hours" value={fHours} onChange={(e) => setFHours(e.target.value)} /></label>
            : <label className="text-xs font-semibold text-mute">{t('pmo_allocation.pct')}<input type="number" min={1} max={100} className="input mt-1 w-full" data-testid="pmoalloc-req-pct" value={fPct} onChange={(e) => setFPct(e.target.value)} /></label>}
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.start')}<input type="date" className="input mt-1 w-full" data-testid="pmoalloc-req-start" value={fStart} onChange={(e) => setFStart(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.end')}<input type="date" className="input mt-1 w-full" data-testid="pmoalloc-req-end" value={fEnd} onChange={(e) => setFEnd(e.target.value)} /></label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="pmoalloc-req-submit" onClick={() => void request()}>{t('pmo_allocation.request')}</button>
          <button type="button" className="btn" data-testid="pmoalloc-qual-check" disabled={!fPersonId.trim() || !fSkill} onClick={() => void checkQualification()}>{t('pmo_allocation.qual_check')}</button>
          <button type="button" className="btn" data-testid="pmoalloc-qual-gaps" onClick={() => void loadGaps()}>{t('pmo_allocation.qual_gaps_load')}</button>
          <button type="button" className="btn" data-testid="pmoalloc-sim-run" onClick={() => void runSim()}>{t('pmo_allocation.simulate')}</button>
          <input className="input" placeholder={t('pmo_allocation.sim_name')} aria-label={t('pmo_allocation.sim_name')} data-testid="pmoalloc-sim-name" value={simName} onChange={(e) => setSimName(e.target.value)} />
          <button type="button" className="btn" data-testid="pmoalloc-sim-save" onClick={() => void saveSim()}>{t('pmo_allocation.sim_save')}</button>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.go_live')}<input type="date" className="input mt-1 w-full" data-testid="pmoalloc-req-golive" value={fGoLive} onChange={(e) => setFGoLive(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="pmoalloc-realloc-run" onClick={() => void runPreview()}>{t('pmo_allocation.realloc_preview')}</button>
        </div>
        {sim && (
          <p className="text-sm" data-testid="pmoalloc-sim-result">
            {t('pmo_allocation.sim_totals', { over: sim.totals.over, tight: sim.totals.tight, ok: sim.totals.ok })} · {sim.rows.filter((r) => r.status === 'over').map((r) => `${r.person_name} ${r.week} ${r.load_pct}%`).join(', ') || t('pmo_allocation.sim_none_over')}
          </p>
        )}
        {qual?.eligibility && (
          <div className="space-y-1 text-sm" data-testid="pmoalloc-qual-result">
            <p className="font-semibold">{t('pmo_allocation.qual_title')}</p>
            <p data-testid="pmoalloc-qual-status">{t('pmo_allocation.qual_status', { status: t(`pmo_allocation.qual_status_${qual.eligibility.status}`) })}
              {qual.eligibility.valid_until ? ` · ${t('pmo_allocation.qual_valid_until', { date: qual.eligibility.valid_until })}` : ''}
              {qual.eligibility.min_level ? ` · ${t('pmo_allocation.qual_min_level', { level: qual.eligibility.min_level })}` : ''}</p>
            {qual.expiry_warning && qual.eligibility.valid_until && (
              <p className="text-lateInk" data-testid="pmoalloc-qual-expiring">{t('pmo_allocation.qual_expiring', { date: qual.eligibility.valid_until })}</p>)}
            {['waived', 'exempt'].includes(qual.eligibility.status) && qual.eligibility.waiver && (
              <p data-testid="pmoalloc-qual-waived">{t('pmo_allocation.qual_waived', { date: qual.eligibility.waiver?.valid_until })}</p>)}
            <p className="font-semibold">{t('pmo_allocation.qual_alternatives')}</p>
            {(qual.alternatives ?? []).length
              ? (qual.alternatives ?? []).map((a) => (
                <p key={a.person_id ?? a.person_name} data-testid={`pmoalloc-qual-alt-${a.person_id}`}>
                  <button type="button" className="btn" onClick={() => { if (a.person_id) setFPersonId(a.person_id); if (a.person_name) setFPerson(a.person_name); }}>
                    {a.person_name} · {a.level}{a.valid_until ? ` · ${t('pmo_allocation.qual_valid_until', { date: a.valid_until })}` : ''}
                  </button>
                </p>))
              : <p data-testid="pmoalloc-qual-no-alt">{t('pmo_allocation.qual_no_alternatives')}</p>}
            <div className="flex flex-wrap items-end gap-2" data-testid="pmoalloc-qual-waiver-form">
              <span className="font-semibold">{t('pmo_allocation.qual_waiver_title')}</span>
              <label className="text-xs font-semibold text-mute">{t('pmo_allocation.qual_waiver_from')}<input type="date" className="input mt-1" data-testid="pmoalloc-waiver-from" value={wFrom} onChange={(e) => setWFrom(e.target.value)} /></label>
              <label className="text-xs font-semibold text-mute">{t('pmo_allocation.qual_waiver_until')}<input type="date" className="input mt-1" data-testid="pmoalloc-waiver-until" value={wUntil} onChange={(e) => setWUntil(e.target.value)} /></label>
              <label className="text-xs font-semibold text-mute">{t('pmo_allocation.qual_waiver_authority')}<Select className="input mt-1" data-testid="pmoalloc-waiver-authority" value={wAuthority} onChange={(e) => setWAuthority(e.target.value)}><option value="steering_board">{t('pmo_allocation.qual_authority_steering_board')}</option><option value="executive_sponsor">{t('pmo_allocation.qual_authority_executive_sponsor')}</option></Select></label>
              <label className="text-xs font-semibold text-mute">{t('pmo_allocation.qual_waiver_reason')}<input className="input mt-1" data-testid="pmoalloc-waiver-reason" value={wReason} onChange={(e) => setWReason(e.target.value)} /></label>
              <button type="button" className="btn" data-testid="pmoalloc-waiver-approve" onClick={() => void approveWaiver()}>{t('pmo_allocation.qual_waiver_approve')}</button>
            </div>
          </div>
        )}
        {gaps && (
          <div className="space-y-1 text-sm" data-testid="pmoalloc-qual-gaps-result">
            <p className="font-semibold">{t('pmo_allocation.qual_gaps_title')}</p>
            <p>{t('pmo_allocation.qual_gaps_summary', { total: gaps.report.total, gaps: gaps.report.gaps.length, expiring: gaps.report.expiring_soon.length, waived: gaps.report.waived })}</p>
            {gaps.rows.map((r) => (
              <p key={`${r.person_id}-${r.skill_code}`} data-testid={`pmoalloc-gap-${r.person_id}-${r.skill_code}`}>
                {r.person_name ?? r.person_id} · {r.skill_code} · {t(`pmo_allocation.qual_status_${r.status}`)}
                {r.valid_until ? ` · ${t('pmo_allocation.qual_valid_until', { date: r.valid_until })}` : ''}
              </p>))}
          </div>
        )}
        {preview && (
          <div className="space-y-1 text-sm" data-testid="pmoalloc-realloc-result">
            <p>{preview.enabled ? t('pmo_allocation.realloc_note') : t('pmo_allocation.realloc_off')}</p>
            {preview.recommendations.map((r) => (
              <p key={`${r.site_id}-${r.rank}`}>#{r.rank} {r.person_name ?? r.site_id} · {t('pmo_allocation.realloc_score', { score: r.score })} · {t(`pmo_allocation.realloc_${r.recommendation}`)} · {t('pmo_allocation.realloc_slack', { days: r.slack_days })}</p>
            ))}
            {preview.metrics && <p>{t('pmo_allocation.realloc_metrics', { before: preview.metrics.baseline.go_live_hit_pct, after: preview.metrics.recommended.go_live_hit_pct, conflicts: preview.metrics.recommended.booking_conflicts, minutes: preview.metrics.recommended.replan_minutes })}</p>}
          </div>
        )}
        {sims.data && sims.data.items.length > 0 && (
          <ul className="space-y-1 text-sm" data-testid="pmoalloc-sim-list">
            {sims.data.items.map((s) => <li key={s.id} data-testid={`pmoalloc-sim-${s.id}`}>{s.name} · {t('pmo_allocation.sim_proposals', { n: s.proposals })}</li>)}
          </ul>
        )}
      </section>
      <WorkforcePanel />
      <ReprioritizationPanel />
      <section className="card space-y-3 p-3" data-testid="pmoalloc-settings">
        <h2 className="font-bold">{t('pmo_allocation.settings_title')}</h2>
        {/* Decision 11: the settings draft is edited inline on this page and saved through the reason dialog; leaving with unsaved settings asks first. */}
        <UnsavedGuard scope="settings" dirty={() => draft !== null} needsReason label={t('pmo_allocation.settings_title')} onSave={async (reason) => { try { await setSettings.mutateAsync({ version: cur.version, default_mode: cur.default_mode, default_weekly_hours: effDraft.default_weekly_hours, over_allocation_pct: effDraft.over_allocation_pct, request_ttl_days: effDraft.request_ttl_days, simulation_weeks: effDraft.simulation_weeks, notify_decisions: effDraft.notify_decisions, reallocation_enabled: effDraft.reallocation_enabled, reallocation_go_live_weight: effDraft.reallocation_go_live_weight, reallocation_capacity_weight: effDraft.reallocation_capacity_weight, reallocation_min_score: effDraft.reallocation_min_score, reallocation_horizon_weeks: effDraft.reallocation_horizon_weeks, reason }); toast(t('settings.audited')); setSetOpen(false); setDraft(null); return true; } catch { return false; } }} />
        <p className="text-sm text-mute">{t('pmo_allocation.settings_note')}</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.default_weekly_hours')}<input type="number" min={1} max={168} className="input mt-1 w-full" data-testid="pmoalloc-set-hours" disabled={!cur.can_edit} value={effDraft.default_weekly_hours} onChange={(e) => setDraft({ ...effDraft, default_weekly_hours: Number(e.target.value) })} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.over_threshold')}<input type="number" min={50} max={200} className="input mt-1 w-full" data-testid="pmoalloc-set-over" disabled={!cur.can_edit} value={effDraft.over_allocation_pct} onChange={(e) => setDraft({ ...effDraft, over_allocation_pct: Number(e.target.value) })} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.request_ttl')}<input type="number" min={1} max={30} className="input mt-1 w-full" data-testid="pmoalloc-set-ttl" disabled={!cur.can_edit} value={effDraft.request_ttl_days} onChange={(e) => setDraft({ ...effDraft, request_ttl_days: Number(e.target.value) })} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.sim_weeks')}<input type="number" min={1} max={26} className="input mt-1 w-full" data-testid="pmoalloc-set-weeks" disabled={!cur.can_edit} value={effDraft.simulation_weeks} onChange={(e) => setDraft({ ...effDraft, simulation_weeks: Number(e.target.value) })} /></label>
          <label className="flex items-center gap-2 text-xs font-semibold text-mute"><input type="checkbox" data-testid="pmoalloc-set-notify" disabled={!cur.can_edit} checked={effDraft.notify_decisions} onChange={(e) => setDraft({ ...effDraft, notify_decisions: e.target.checked })} />{t('pmo_allocation.notify_decisions')}</label>
          <label className="flex items-center gap-2 text-xs font-semibold text-mute"><input type="checkbox" data-testid="pmoalloc-set-realloc" disabled={!cur.can_edit} checked={effDraft.reallocation_enabled} onChange={(e) => setDraft({ ...effDraft, reallocation_enabled: e.target.checked })} />{t('pmo_allocation.realloc_enabled')}</label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.realloc_go_live_weight')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmoalloc-set-realloc-golive-weight" disabled={!cur.can_edit} value={effDraft.reallocation_go_live_weight} onChange={(e) => setDraft({ ...effDraft, reallocation_go_live_weight: Number(e.target.value) })} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.realloc_capacity_weight')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmoalloc-set-realloc-capacity-weight" disabled={!cur.can_edit} value={effDraft.reallocation_capacity_weight} onChange={(e) => setDraft({ ...effDraft, reallocation_capacity_weight: Number(e.target.value) })} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.realloc_min_score')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmoalloc-set-realloc-min-score" disabled={!cur.can_edit} value={effDraft.reallocation_min_score} onChange={(e) => setDraft({ ...effDraft, reallocation_min_score: Number(e.target.value) })} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.realloc_horizon')}<input type="number" min={1} max={26} className="input mt-1 w-full" data-testid="pmoalloc-set-realloc-horizon" disabled={!cur.can_edit} value={effDraft.reallocation_horizon_weeks} onChange={(e) => setDraft({ ...effDraft, reallocation_horizon_weeks: Number(e.target.value) })} /></label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="pmoalloc-set-save" disabled={!cur.can_edit} onClick={() => setSetOpen(true)}>{t('pmo_allocation.save_settings')}</button>
          <button type="button" className="btn" data-testid="pmoalloc-export" onClick={() => void downloadFile('/pmo/allocations/export', { region_id: region || undefined, status: status || undefined })}>{t('pmo_allocation.export_csv')}</button>
        </div>
      </section>
      {setOpen && (
        <FormDialog open onClose={() => setSetOpen(false)} testid="pmoalloc-set-dialog" title={t('pmo_allocation.save_settings')} busy={setSettings.isPending} error={setSettings.isError ? errText(setSettings.error, t) : null} onSubmit={saveSettings}>
          <p className="text-sm text-mute">{t('pmo_allocation.settings_note')}</p>
        </FormDialog>
      )}
    </div>
  );
}

/** Workforce planning (migration 11621): demand vs supply by skill/period with gap, hiring need, succession and scenarios. */
function WorkforcePanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const wf = usePmoWorkforce();
  const setWf = useSetPmoWorkforceSettings();
  const [reason, setReason] = useState('');
  const [skill, setSkill] = useState('');
  const [period, setPeriod] = useState('');
  const [scenario, setScenario] = useState('base');
  const [demand, setDemand] = useState('0');
  const [supply, setSupply] = useState('0');
  const [contractor, setContractor] = useState('0');
  const [succession, setSuccession] = useState('0');
  const [draft, setDraft] = useState<{ enabled: boolean; horizon_periods: number; target_utilisation_pct: number; overload_pct: number; contractor_share_cap_pct: number } | null>(null);
  if (!wf.data) return <section className="card space-y-2 p-3" data-testid="pmowf-loading"><h2 className="font-bold">{t('pmo_allocation.wf_title')}</h2><LoadingSkeleton testid="pmowf-skeleton" /></section>;
  const cur = wf.data;
  const eff = draft ?? { enabled: cur.enabled, horizon_periods: cur.horizon_periods, target_utilisation_pct: cur.target_utilisation_pct, overload_pct: cur.overload_pct, contractor_share_cap_pct: cur.contractor_share_cap_pct };
  const refresh = () => void qc.invalidateQueries({ queryKey: ['pmo-workforce'] });
  const saveSettings = async () => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    try { await setWf.mutateAsync({ version: cur.version, ...eff, reason: reason.trim() }); toast(t('settings.audited')); setDraft(null); }
    catch (e) { toast(errText(e, t)); }
  };
  const addRow = async () => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    try {
      await api.post('/pmo/workforce/plan', { body: { skill: skill.trim(), period: period.trim(), scenario: scenario.trim() || 'base', demand_fte: Number(demand), supply_fte: Number(supply), contractor_fte: Number(contractor), succession_ready_fte: Number(succession), reason: reason.trim() } });
      toast(t('pmo_allocation.wf_saved')); refresh();
    } catch (e) { toast(errText(e, t)); }
  };
  const deleteRow = async (id: string) => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    try { await api.post(`/pmo/workforce/plan/${id}/delete`, { body: { reason: reason.trim() } }); toast(t('pmo_allocation.wf_saved')); refresh(); }
    catch (e) { toast(errText(e, t)); }
  };
  return (
    <section className="card space-y-3 p-3" data-testid="pmowf-panel">
      <h2 className="font-bold">{t('pmo_allocation.wf_title')}</h2>
      <p className="text-sm text-mute">{t('pmo_allocation.wf_note')}</p>
      {!cur.enabled && <p className="text-sm" data-testid="pmowf-off">{t('pmo_allocation.wf_off')}</p>}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="flex items-center gap-2 text-xs font-semibold text-mute"><input type="checkbox" data-testid="pmowf-enabled" disabled={!cur.can_edit} checked={eff.enabled} onChange={(e) => setDraft({ ...eff, enabled: e.target.checked })} />{t('pmo_allocation.wf_enabled')}</label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_horizon')}<input type="number" min={1} max={36} className="input mt-1 w-full" data-testid="pmowf-horizon" disabled={!cur.can_edit} value={eff.horizon_periods} onChange={(e) => setDraft({ ...eff, horizon_periods: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_target')}<input type="number" min={1} max={100} className="input mt-1 w-full" data-testid="pmowf-target" disabled={!cur.can_edit} value={eff.target_utilisation_pct} onChange={(e) => setDraft({ ...eff, target_utilisation_pct: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_overload')}<input type="number" min={50} max={300} className="input mt-1 w-full" data-testid="pmowf-overload" disabled={!cur.can_edit} value={eff.overload_pct} onChange={(e) => setDraft({ ...eff, overload_pct: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_cap')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmowf-cap" disabled={!cur.can_edit} value={eff.contractor_share_cap_pct} onChange={(e) => setDraft({ ...eff, contractor_share_cap_pct: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.reason')}<input className="input mt-1 w-full" data-testid="pmowf-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
      <button type="button" className="btn" data-testid="pmowf-save-settings" disabled={!cur.can_edit} onClick={() => void saveSettings()}>{t('pmo_allocation.wf_save_settings')}</button>
      {cur.rows.length === 0
        ? <p className="text-sm text-mute" data-testid="pmowf-empty">{t('pmo_allocation.wf_empty')}</p>
        : (
          <div className="space-y-1 text-sm" role="table" aria-label={t('pmo_allocation.wf_title')}>
            {cur.rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2" role="row" data-testid={`pmowf-row-${r.id}`}>
                <span className="chip bg-card2 text-mute">{t(`pmo_allocation.wf_status_${r.status}`)}</span>
                <span>{r.skill} · {r.period} · {r.scenario}</span>
                <span>{t('pmo_allocation.wf_gap')}: {r.gap_fte}</span>
                <span>{t('pmo_allocation.wf_hiring')}: {r.hiring_need_fte}</span>
                <span>{t('pmo_allocation.wf_succession_cov')}: {r.succession_coverage_pct ?? '—'}%</span>
                {cur.can_edit && <button type="button" className="btn" data-testid={`pmowf-delete-${r.id}`} onClick={() => void deleteRow(r.id)}>{t('pmo_allocation.wf_delete')}</button>}
              </div>
            ))}
          </div>
        )}
      {cur.contractor_cap_breaches.length > 0 && <p className="text-sm" data-testid="pmowf-breaches">{t('pmo_allocation.wf_breaches')}: {cur.contractor_cap_breaches.join(', ')}</p>}
      {cur.succession_thin_spots.length > 0 && <p className="text-sm" data-testid="pmowf-thin">{t('pmo_allocation.wf_thin')}: {cur.succession_thin_spots.join(', ')}</p>}
      {cur.scenarios.length > 0 && (
        <p className="text-sm" data-testid="pmowf-scenarios">{t('pmo_allocation.wf_scenarios')}: {cur.scenarios.map((s) => `${s.name} (${t('pmo_allocation.wf_shortfall')} ${s.shortfall_fte})`).join(' · ')}</p>
      )}
      {cur.can_edit && (
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.skill')}<input className="input mt-1 w-full" data-testid="pmowf-skill" value={skill} onChange={(e) => setSkill(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_period')}<input className="input mt-1 w-full" dir="ltr" data-testid="pmowf-period" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_scenario')}<input className="input mt-1 w-full" data-testid="pmowf-scenario" value={scenario} onChange={(e) => setScenario(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_demand')}<input type="number" min={0} className="input mt-1 w-full" data-testid="pmowf-demand" value={demand} onChange={(e) => setDemand(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_supply')}<input type="number" min={0} className="input mt-1 w-full" data-testid="pmowf-supply" value={supply} onChange={(e) => setSupply(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_contractor')}<input type="number" min={0} className="input mt-1 w-full" data-testid="pmowf-contractor" value={contractor} onChange={(e) => setContractor(e.target.value)} /></label>
          <label className="text-xs font-semibold text-mute">{t('pmo_allocation.wf_succession')}<input type="number" min={0} className="input mt-1 w-full" data-testid="pmowf-succession" value={succession} onChange={(e) => setSuccession(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="pmowf-add" onClick={() => void addRow()}>{t('pmo_allocation.wf_add_row')}</button>
        </div>
      )}
    </section>
  );
}

/** Dynamic reprioritization (migration 11621): stored settings, signal-driven preview, human approval, decision register. Nothing applies silently. */
function ReprioritizationPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const rp = usePmoReprioritization();
  const setRp = useSetPmoReprioritizationSettings();
  const [reason, setReason] = useState('');
  const [proposer, setProposer] = useState('');
  const [items, setItems] = useState<PmoReprioritizationItemInput[]>([
    { id: '', current_rank: 1, current_score: 50, funding_delta_pct: 0, risk_delta: 0, strategy_delta: 0 },
    { id: '', current_rank: 2, current_score: 50, funding_delta_pct: 0, risk_delta: 0, strategy_delta: 0 },
  ]);
  const [proposals, setProposals] = useState<PmoReprioritizationProposal[] | null>(null);
  const [approved, setApproved] = useState<string[]>([]);
  const [draft, setDraft] = useState<{ enabled: boolean; funding_weight: number; risk_weight: number; strategy_weight: number; min_change_score: number; max_rank_move: number } | null>(null);
  if (!rp.data) return <section className="card space-y-2 p-3" data-testid="pmorp-loading"><h2 className="font-bold">{t('pmo_allocation.rp_title')}</h2><LoadingSkeleton testid="pmorp-skeleton" /></section>;
  const cur = rp.data;
  const eff = draft ?? { enabled: cur.enabled, funding_weight: Number(cur.funding_weight), risk_weight: Number(cur.risk_weight), strategy_weight: Number(cur.strategy_weight), min_change_score: Number(cur.min_change_score), max_rank_move: Number(cur.max_rank_move) };
  const refresh = () => void qc.invalidateQueries({ queryKey: ['pmo-reprioritization'] });
  const saveSettings = async () => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    try { await setRp.mutateAsync({ version: cur.version, ...eff, reason: reason.trim() }); toast(t('settings.audited')); setDraft(null); }
    catch (e) { toast(errText(e, t)); }
  };
  const validItems = items.filter((i) => i.id.trim());
  const preview = async () => {
    try {
      const r = await api.post<{ enabled: boolean; proposals: PmoReprioritizationProposal[] }>('/pmo/allocations/reprioritization-preview', { body: { items: validItems } });
      setProposals(r.proposals); setApproved(r.proposals.map((p) => p.id));
      if (!r.enabled) toast(t('pmo_allocation.rp_off'));
    } catch (e) { toast(errText(e, t)); }
  };
  const decide = async () => {
    if (reason.trim().length < 3) { toast(t('pmo_allocation.reason_short')); return; }
    try {
      await api.post('/pmo/allocations/reprioritization-decision', { body: { items: validItems, proposer_id: proposer.trim(), reason: reason.trim(), approved_ids: approved } });
      toast(t('pmo_allocation.rp_decided')); setProposals(null); refresh();
    } catch (e) { toast(errText(e, t)); }
  };
  const setItem = (idx: number, patch: Partial<PmoReprioritizationItemInput>) => setItems(items.map((i, j) => (j === idx ? { ...i, ...patch } : i)));
  return (
    <section className="card space-y-3 p-3" data-testid="pmorp-panel">
      <h2 className="font-bold">{t('pmo_allocation.rp_title')}</h2>
      <p className="text-sm text-mute">{t('pmo_allocation.rp_note')}</p>
      {!cur.enabled && <p className="text-sm" data-testid="pmorp-off">{t('pmo_allocation.rp_off')}</p>}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="flex items-center gap-2 text-xs font-semibold text-mute"><input type="checkbox" data-testid="pmorp-enabled" disabled={!cur.can_edit} checked={eff.enabled} onChange={(e) => setDraft({ ...eff, enabled: e.target.checked })} />{t('pmo_allocation.rp_enabled')}</label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_funding_weight')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmorp-funding-weight" disabled={!cur.can_edit} value={eff.funding_weight} onChange={(e) => setDraft({ ...eff, funding_weight: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_risk_weight')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmorp-risk-weight" disabled={!cur.can_edit} value={eff.risk_weight} onChange={(e) => setDraft({ ...eff, risk_weight: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_strategy_weight')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmorp-strategy-weight" disabled={!cur.can_edit} value={eff.strategy_weight} onChange={(e) => setDraft({ ...eff, strategy_weight: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_min_change')}<input type="number" min={0} max={100} className="input mt-1 w-full" data-testid="pmorp-min-change" disabled={!cur.can_edit} value={eff.min_change_score} onChange={(e) => setDraft({ ...eff, min_change_score: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_max_move')}<input type="number" min={1} max={50} className="input mt-1 w-full" data-testid="pmorp-max-move" disabled={!cur.can_edit} value={eff.max_rank_move} onChange={(e) => setDraft({ ...eff, max_rank_move: Number(e.target.value) })} /></label>
        <label className="text-xs font-semibold text-mute">{t('pmo_allocation.reason')}<input className="input mt-1 w-full" data-testid="pmorp-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
      <button type="button" className="btn" data-testid="pmorp-save-settings" disabled={!cur.can_edit} onClick={() => void saveSettings()}>{t('pmo_allocation.rp_save_settings')}</button>
      <div className="space-y-2">
        {items.map((item, idx) => (
          <div key={idx} className="grid gap-2 sm:grid-cols-6" data-testid={`pmorp-item-${idx}`}>
            <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_item_id')}<input className="input mt-1 w-full" data-testid={`pmorp-item-id-${idx}`} value={item.id} onChange={(e) => setItem(idx, { id: e.target.value })} /></label>
            <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_rank')}<input type="number" min={1} className="input mt-1 w-full" data-testid={`pmorp-item-rank-${idx}`} value={item.current_rank} onChange={(e) => setItem(idx, { current_rank: Number(e.target.value) })} /></label>
            <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_score')}<input type="number" className="input mt-1 w-full" data-testid={`pmorp-item-score-${idx}`} value={item.current_score} onChange={(e) => setItem(idx, { current_score: Number(e.target.value) })} /></label>
            <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_funding_delta')}<input type="number" min={-100} max={100} className="input mt-1 w-full" data-testid={`pmorp-item-funding-${idx}`} value={item.funding_delta_pct} onChange={(e) => setItem(idx, { funding_delta_pct: Number(e.target.value) })} /></label>
            <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_risk_delta')}<input type="number" min={-100} max={100} className="input mt-1 w-full" data-testid={`pmorp-item-risk-${idx}`} value={item.risk_delta} onChange={(e) => setItem(idx, { risk_delta: Number(e.target.value) })} /></label>
            <label className="text-xs font-semibold text-mute">{t('pmo_allocation.rp_strategy_delta')}<input type="number" min={-100} max={100} className="input mt-1 w-full" data-testid={`pmorp-item-strategy-${idx}`} value={item.strategy_delta} onChange={(e) => setItem(idx, { strategy_delta: Number(e.target.value) })} /></label>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="pmorp-add-item" onClick={() => setItems([...items, { id: '', current_rank: items.length + 1, current_score: 50, funding_delta_pct: 0, risk_delta: 0, strategy_delta: 0 }])}>{t('pmo_allocation.rp_add_item')}</button>
          <button type="button" className="btn" data-testid="pmorp-preview" disabled={!cur.enabled || validItems.length === 0} onClick={() => void preview()}>{t('pmo_allocation.rp_preview')}</button>
        </div>
      </div>
      {proposals !== null && (
        <div className="space-y-2 text-sm" data-testid="pmorp-proposals">
          {proposals.length === 0
            ? <p className="text-mute">{t('pmo_allocation.rp_no_proposals')}</p>
            : proposals.map((p) => (
              <label key={p.id} className="flex flex-wrap items-center gap-2" data-testid={`pmorp-proposal-${p.id}`}>
                <input type="checkbox" data-testid={`pmorp-approve-${p.id}`} checked={approved.includes(p.id)} onChange={(e) => setApproved(e.target.checked ? [...approved, p.id] : approved.filter((x) => x !== p.id))} />
                <span>{p.id}: {t('pmo_allocation.rp_move', { from: p.from_rank, to: p.to_rank })} · {t('pmo_allocation.rp_delta')} {p.score_delta} · {p.drivers.map((d) => t(`pmo_allocation.rp_driver_${d}`)).join(', ')}</span>
              </label>
            ))}
          <label className="block text-xs font-semibold text-mute">{t('pmo_allocation.rp_proposer')}<input className="input mt-1 w-full" data-testid="pmorp-proposer" value={proposer} onChange={(e) => setProposer(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="pmorp-decide" disabled={proposals.length === 0 || !proposer.trim()} onClick={() => void decide()}>{t('pmo_allocation.rp_decide')}</button>
        </div>
      )}
      {cur.decisions.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="pmorp-decisions">
          {cur.decisions.map((d) => (
            <li key={d.id} data-testid={`pmorp-decision-${d.id}`}>{t(`pmo_allocation.rp_status_${d.status}`)} · {d.approved_ids.join(', ') || '—'} · {d.reason}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
