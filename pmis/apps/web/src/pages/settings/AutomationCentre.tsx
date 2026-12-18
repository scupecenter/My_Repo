import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { usePicker } from '@/api/admin';
import { useRegions } from '@/api/sites';
import { getAlertRuleDryRun, getAlertRuleLog, useAlertRuleRuns, useAlertRules, useAssignmentRules, useCreateAlertRule, useCreateAssignmentRule, useDispatchSkills, useSetDispatchSkills, useUpdateAssignmentRule } from '@/api/settings';
import type { AlertRuleDryRun, AlertRuleLog } from '@/api/settings';
import type { AlertRule, AlertRuleTemplate, AssignmentRule, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { alertRuleTargetHref } from '@/lib/alertRuleTargets';
import { fmtDateTime } from '@/lib/time';

/** Preview (dry run) and log of one rule: read only, nothing is sent. */
function RuleProbe({ rule }: { rule: AlertRule }) {
  const { id, code } = rule;
  const { t, i18n } = useTranslation();
  const [dry, setDry] = useState<AlertRuleDryRun | null>(null);
  const [log, setLog] = useState<AlertRuleLog | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const go = async (what: 'dry' | 'log') => {
    setBusy(true); setErr(false);
    try { if (what === 'dry') setDry(await getAlertRuleDryRun(id)); else setLog(await getAlertRuleLog(id)); } catch { setErr(true); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy} title={t('automation.dry_tip')} data-testid={`au-dry-${code}`} onClick={() => void go('dry')}>{t('automation.dry')}</button>
        <button className="btn" disabled={busy} title={t('automation.log_tip')} data-testid={`au-log-${code}`} onClick={() => void go('log')}>{t('automation.log')}</button>
      </div>
      {err && <p className="text-xs text-danger" role="alert">{t('automation.probe_failed')}</p>}
      {dry && <p className="text-xs" data-testid={`au-dry-out-${code}`}>{t('automation.dry_result', { count: dry.would_fire, n: dry.notifications })}{dry.targets.length > 0 ? ` ${dry.targets.map((x) => x.target).join(', ')}` : ''}</p>}
      {log && (
        <div className="text-xs" data-testid={`au-log-out-${code}`}>
          {log.fires.length === 0 ? <p className="text-mute">{t('automation.log_empty')}</p> : (
            <ul className="list-disc ps-4">{log.fires.slice(0, 8).map((f) => {
              const href = alertRuleTargetHref(rule, f.target);
              return <li key={`${f.period_key}-${f.target}`}>{fmtDateTime(f.fired_at, i18n.language)} · {href ? <Link className="underline" to={href}>{f.target}</Link> : f.target}</li>;
            })}</ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Settings, Alerts, Automation (admin only): the "when ... do" view over the alert rules (contract 0.15.473, migration 0614). It adds no engine: a
 * rule is an alert rule (0.15.242), the only action is a notification, and a template only creates a normal alert rule through the same call as the
 * Rules screen, with a reason. Runs are done by the system (no actor) and show here and in the Audit Log as `alert_rule_run`.
 */
export function AutomationCentre() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const rules = useAlertRules();
  const runs = useAlertRuleRuns();
  const create = useCreateAlertRule();
  const [pick, setPick] = useState<AlertRuleTemplate | null>(null);
  if (!rules.data) return <section className="card p-4" data-testid="page-automation">
      <p><Link className="underline" to="/ai/design48/automation">AI automation and operations manager</Link></p><QueryFallback queries={[rules]} testid="au-loading" /></section>;
  const { rules: list, catalogue } = rules.data;
  const ar = i18n.language === 'ar';
  const lastRun = (id: string) => runs.data?.runs.find((r) => r.rule_id === id);
  const regName = (key: string) => { const r = catalogue.registers.find((x) => x.register_key === key); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : key; };
  const kpiName = (code: string) => { const k = catalogue.kpis.find((x) => x.code === code); return k ? (ar ? k.label_ar : k.label_en) : code; };
  const when = (r: AlertRule) => {
    const p = r.params as Record<string, unknown>;
    return t(`automation.when_${r.kind}`, {
      register: regName(String(p.register_key ?? '')), state: String(p.state ?? ''), days: String(p.days ?? ''), kpi: kpiName(String(p.kpi ?? '')),
      op: t(`alertRules.op_${String(p.op ?? 'above')}`), value: String(p.value ?? ''), min: String(p.min_rows ?? 1), defaultValue: t(`alertRules.kind_${r.kind}`),
    });
  };
  const then = (r: AlertRule) => r.audience.type === 'module'
    ? t('automation.then_module', { module: catalogue.modules.find((m) => m.key === r.audience.module)?.name_en ?? String(r.audience.module ?? '') })
    : t('automation.then_admins');
  const freeCode = (id: string) => { let c = `tpl-${id}`; let i = 2; while (list.some((x) => x.code === c)) { c = `tpl-${id}-${i}`; i += 1; } return c; };
  const add = (reason: string) => {
    if (!pick) return;
    create.mutate({
      code: freeCode(pick.id), kind: pick.kind as never, params: pick.params, audience: pick.audience,
      title_en: pick.title_en, title_ar: pick.title_ar, body_en: pick.body_en, body_ar: pick.body_ar, link: pick.link, enabled: true, reason,
    }, { onSuccess: () => { toast(t('automation.added')); setPick(null); } });
  };
  return (
    <section className="space-y-4" data-testid="page-automation">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('automation.title')}</h2>
        <p className="text-sm text-mute">{t('automation.note')}</p>
      </header>

      <div className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{t('automation.active')}</h3>
          <Link className="btn" to="/admin/settings/alerts/rules" data-testid="au-manage">{t('automation.manage')}</Link>
        </div>
        {list.length === 0 && <p className="text-sm text-mute" data-testid="au-empty">{t('automation.empty')}</p>}
        <ul className="grid gap-3 md:grid-cols-2">
          {list.map((r) => {
            const run = lastRun(r.id);
            return (
              <li key={r.id} className="rounded-lg border border-line p-3" data-testid={`au-rule-${r.code}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-mute">{r.code}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${r.enabled ? 'bg-accent/10 text-accent' : 'bg-card2 text-mute'}`}>{r.enabled ? t('automation.on') : t('automation.off')}{r.locked ? ` · ${t('automation.locked')}` : ''}</span>
                </div>
                <p className="mt-2 text-sm"><span className="font-semibold">{t('automation.when')}</span> {when(r)}</p>
                <p className="text-sm"><span className="font-semibold">{t('automation.then')}</span> {then(r)}</p>
                <p className="mt-2 text-xs text-mute" data-testid={`au-last-${r.code}`}>
                  {run ? t('automation.last_run', { at: fmtDateTime(run.run_at, i18n.language), count: run.fired }) : t('automation.never_run')}
                </p>
                <RuleProbe rule={r} />
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{t('automation.templates')}</h3>
        <p className="text-xs text-mute">{t('automation.templates_note')}</p>
        <ul className="grid gap-3 md:grid-cols-2">
          {catalogue.templates.map((x) => (
            <li key={x.id} className="flex flex-col justify-between gap-2 rounded-lg border border-dashed border-line p-3" data-testid={`au-tpl-${x.id}`}>
              <div>
                <p className="text-sm font-semibold">{ar ? x.title_ar : x.title_en}</p>
                <p className="text-sm"><span className="font-semibold">{t('automation.when')}</span> {t(`alertRules.kind_${x.kind}`)}</p>
                <p className="text-xs text-mute">{ar ? x.body_ar : x.body_en}</p>
              </div>
              <button className="btn btn-accent self-start" data-testid={`au-use-${x.id}`} onClick={() => setPick(x)}>{t('automation.use')}</button>
            </li>
          ))}
        </ul>
      </div>

      <div className="card space-y-2 p-4">
        <h3 className="font-semibold">{t('automation.runs')}</h3>
        <p className="text-xs text-mute">{t('automation.runs_note')}</p>
        <table className="w-full text-sm">
          <thead><tr className="text-mute">
            <th className="p-1 text-start">{t('automation.col_time')}</th><th className="p-1 text-start">{t('alertRules.col_code')}</th>
            <th className="p-1 text-start">{t('automation.col_fired')}</th><th className="p-1 text-start">{t('automation.col_actor')}</th>
          </tr></thead>
          <tbody>
            {(runs.data?.runs ?? []).map((r) => (
              <tr key={r.id} className="border-t border-line" data-testid={`au-run-${r.id}`}>
                <td className="p-1">{fmtDateTime(r.run_at, i18n.language)}</td>
                <td className="p-1 font-mono text-xs">{r.rule_code}</td>
                <td className="p-1">{r.fired}</td>
                <td className="p-1">{t('automation.system')}</td>
              </tr>
            ))}
            {runs.data && runs.data.runs.length === 0 && <tr><td colSpan={4} className="p-2 text-center text-mute" data-testid="au-no-runs">{t('automation.no_runs')}</td></tr>}
          </tbody>
        </table>
        <Link className="text-xs underline" to="/audit" data-testid="au-audit-link">{t('automation.audit_link')}</Link>
      </div>

      <AssignmentRules />
      <DispatchSkillsCard />

      {pick && (
        <FormDialog open onClose={() => setPick(null)} testid="au-dialog" title={t('automation.use_title', { name: ar ? pick.title_ar : pick.title_en })} busy={create.isPending}
          error={create.isError ? errText(create.error, t) : null} onSubmit={add}>
          <p className="text-sm text-mute">{t('automation.use_note', { code: freeCode(pick.id) })}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Assignment rules (contract 0.15.1495, migration 1495): who a step opens to. A rule only chooses among people the Responsibility Matrix, the grants and
 * the region already allow (the database re-checks when the step opens), so it widens nothing. Remove hides the rule, it is never deleted.
 */
function AssignmentRules() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const rules = useAssignmentRules();
  const regions = useRegions();
  const create = useCreateAssignmentRule();
  const update = useUpdateAssignmentRule();
  const [open, setOpen] = useState(false);
  const [applies, setApplies] = useState<'task' | 'record'>('task');
  const [region, setRegion] = useState('');
  const [key, setKey] = useState('');
  const [kind, setKind] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const picker = usePicker(who ? '' : search);
  const regName = (id: number | null) => { if (id == null) return t('automation.assign_any_region'); const r = regions.data?.find((x) => x.id === id); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : String(id); };
  const reset = () => { setOpen(false); setRegion(''); setKey(''); setKind(''); setNote(''); setSearch(''); setWho(null); };
  const save = () => {
    if (!who) return;
    create.mutate({ applies_to: applies, region_id: region ? Number(region) : null, item_key: key.trim() || null, level_kind: (kind || null) as never, user_id: who.id, enabled: true, note: note.trim() || null },
      { onSuccess: () => { toast(t('automation.assign_added')); reset(); } });
  };
  const toggle = (r: AssignmentRule) => update.mutate({ id: r.id, version: r.version, body: { enabled: !r.enabled } });
  const remove = (r: AssignmentRule) => update.mutate({ id: r.id, version: r.version, body: { removed: true } }, { onSuccess: () => toast(t('automation.assign_removed')) });
  return (
    <div className="card space-y-3 p-4" data-testid="assign-rules">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold" title={t('automation.assign_tip')}>{t('automation.assign_title')}</h3>
        <button className="btn btn-accent" data-testid="assign-add" onClick={() => setOpen((v) => !v)}>{t('automation.assign_add')}</button>
      </div>
      <p className="text-xs text-mute">{t('automation.assign_note')}</p>
      {rules.data && rules.data.length === 0 && <p className="text-sm text-mute" data-testid="assign-empty">{t('automation.assign_empty')}</p>}
      <ul className="space-y-2">
        {(rules.data ?? []).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3" data-testid={`assign-rule-${r.id}`}>
            <span className="text-sm">{t('automation.assign_sum', {
              applies: t(`automation.assign_${r.applies_to}`), region: regName(r.region_id ?? null), key: r.item_key || t('automation.assign_key_ph'),
              kind: r.level_kind ? t(`automation.assign_${r.level_kind}`) : t('automation.assign_any_kind'), person: r.user_name ?? r.user_id,
            })}{r.note ? ` · ${r.note}` : ''}</span>
            <span className="flex items-center gap-2">
              <button className="btn" data-testid={`assign-toggle-${r.id}`} aria-pressed={r.enabled} onClick={() => toggle(r)}>{r.enabled ? t('automation.assign_enabled') : t('automation.assign_disabled')}</button>
              <button className="btn" data-testid={`assign-remove-${r.id}`} onClick={() => remove(r)}>{t('automation.assign_remove')}</button>
            </span>
          </li>
        ))}
      </ul>
      {(create.isError || update.isError) && <p className="text-sm text-danger" role="alert" data-testid="assign-error">{errText((create.error ?? update.error)!, t)}</p>}
      {open && (
        <div className="grid gap-3 rounded-lg border border-dashed border-line p-3 md:grid-cols-2" data-testid="assign-form">
          <label className="text-sm">{t('automation.assign_applies')}
            <select className="input mt-1" data-testid="assign-applies" value={applies} onChange={(e) => setApplies(e.target.value as 'task' | 'record')}>
              <option value="task">{t('automation.assign_task')}</option><option value="record">{t('automation.assign_record')}</option>
            </select>
          </label>
          <label className="text-sm">{t('automation.assign_region')}
            <select className="input mt-1" data-testid="assign-region" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">{t('automation.assign_any_region')}</option>
              {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{ar && r.name_ar ? r.name_ar : r.name_en}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('automation.assign_key')}
            <input className="input mt-1" data-testid="assign-key" maxLength={80} placeholder={t('automation.assign_key_ph')} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label className="text-sm">{t('automation.assign_kind')}
            <select className="input mt-1" data-testid="assign-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">{t('automation.assign_any_kind')}</option>
              <option value="entry">{t('automation.assign_entry')}</option><option value="review">{t('automation.assign_review')}</option><option value="approve">{t('automation.assign_approve')}</option>
            </select>
          </label>
          <div className="text-sm">{t('automation.assign_person')}
            {who ? (
              <p className="mt-1 flex items-center gap-2"><span data-testid="assign-who">{who.name}</span><button className="btn" onClick={() => { setWho(null); setSearch(''); }}>{t('automation.assign_remove')}</button></p>
            ) : (
              <>
                <input className="input mt-1" data-testid="assign-search" placeholder={t('automation.assign_person_ph')} value={search} onChange={(e) => setSearch(e.target.value)} />
                <ul className="mt-1 max-h-40 overflow-y-auto">
                  {(picker.data ?? []).map((u) => <li key={u.id}><button className="w-full px-2 py-1 text-start hover:bg-card2" data-testid={`assign-pick-${u.id}`} onClick={() => setWho({ id: u.id, name: u.display_name })}>{u.display_name}</button></li>)}
                </ul>
              </>
            )}
          </div>
          <label className="text-sm">{t('automation.assign_note_label')}
            <input className="input mt-1" data-testid="assign-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="md:col-span-2"><button className="btn btn-accent" data-testid="assign-save" disabled={!who || create.isPending} onClick={save}>{t('automation.assign_save')}</button></div>
        </div>
      )}
    </div>
  );
}

/**
 * Dispatch skills (contract 0.15.827, migration 2070): the guarded setting `dispatch.skills` - the skills a person has, used by the
 * smart dispatch suggestion (skill match first, then lightest open load). Skill codes reuse the capacity-plan catalogue when it exists.
 * System Admin only; every change carries a reason and shows in the Audit Log as `dispatch_skills_update`. Saving replaces the whole map.
 */
function DispatchSkillsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const skills = useDispatchSkills();
  const save = useSetDispatchSkills();
  const [search, setSearch] = useState('');
  const picker = usePicker(search);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const state = skills.data;
  const rows = edit ?? Object.fromEntries(Object.entries(state?.user_skills ?? {}).map(([u, codes]) => [u, codes.join(', ')]));
  const ids = Object.keys(rows);
  const pick = (u: UserPickerItem) => { setEdit({ ...rows, [u.id]: '' }); setNames({ ...names, [u.id]: u.display_name }); setSearch(''); };
  const name = (id: string) => names[id] ?? id.slice(0, 8);
  const setCodes = (id: string, v: string) => setEdit({ ...rows, [id]: v });
  const drop = (id: string) => { const n = { ...rows }; delete n[id]; setEdit(n); };
  const submit = (reason: string) => {
    const user_skills = Object.fromEntries(ids.map((id) => [id, (rows[id] ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 30)]).filter(([, c]) => (c as string[]).length > 0));
    save.mutate({ version: state?.version ?? 0, body: { user_skills, reason } }, { onSuccess: () => { toast(t('automation.skills_saved')); setEdit(null); setConfirming(false); } });
  };
  return (
    <div className="card space-y-3 p-4" data-testid="dispatch-skills">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold" title={t('automation.skills_tip')}>{t('automation.skills_title')}</h3>
      </div>
      <p className="text-xs text-mute">{t('automation.skills_note')}</p>
      {!state && <QueryFallback queries={[skills]} testid="skills-loading" />}
      {state && (
        <>
          {ids.length === 0 && <p className="text-sm text-mute" data-testid="skills-empty">{t('automation.skills_empty')}</p>}
          <ul className="space-y-2">
            {ids.map((id) => (
              <li key={id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2" data-testid={`skills-row-${id}`}>
                <span className="w-40 truncate text-sm" data-testid={`skills-name-${id}`}>{name(id)}</span>
                <input className="input flex-1" data-testid={`skills-codes-${id}`} placeholder={t('automation.skills_codes_ph')} value={rows[id] ?? ''} onChange={(e) => setCodes(id, e.target.value)} />
                <button type="button" className="btn" data-testid={`skills-drop-${id}`} onClick={() => drop(id)}>{t('automation.assign_remove')}</button>
              </li>
            ))}
          </ul>
          <div className="text-sm">
            <input className="input mt-1" data-testid="skills-search" placeholder={t('automation.assign_person_ph')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <ul className="mt-1 max-h-40 overflow-y-auto">
              {(picker.data ?? []).filter((u) => !(u.id in rows)).map((u) => <li key={u.id}><button type="button" className="w-full px-2 py-1 text-start hover:bg-card2" data-testid={`skills-pick-${u.id}`} onClick={() => pick(u)}>{u.display_name}</button></li>)}
            </ul>
          </div>
          {save.isError && <p className="text-sm text-danger" role="alert" data-testid="skills-error">{errText(save.error, t)}</p>}
          {edit && !confirming && <button type="button" className="btn btn-accent" data-testid="skills-save-open" onClick={() => setConfirming(true)}>{t('automation.skills_save')}</button>}
          {confirming && <FormDialog open onClose={() => setConfirming(false)} testid="skills-save" title={t('automation.skills_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null} onSubmit={submit}><p className="text-sm text-mute">{t('automation.skills_note')}</p></FormDialog>}
        </>
      )}
    </div>
  );
}
