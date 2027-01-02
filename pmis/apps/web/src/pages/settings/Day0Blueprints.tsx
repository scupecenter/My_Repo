import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  previewBlueprint, useApplyBlueprint, useBlueprintInstanceAction, useBlueprints,
  useCompleteDay0, useDay0, useRecordDay0Step, useSetBlueprintSettings, useSetDay0Settings,
  type BlueprintParams, type BlueprintPreview, type Day0StepStatus, type SectorBlueprint,
} from '@/api/day0Blueprints';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Day-0 onboarding wizard (Settings > Client Setup > Day-0) and sector automation
 * blueprints (Settings > Alerts > Sector blueprints), contract 0.15.99980.
 * Screen-only: every step links to the settings screen that owns the work, the
 * wizard state is resumable and audited, and a blueprint is previewed before it
 * is applied as ordinary automation flows.
 */

/**
 * The one settings-save reason dialog both sections share (duplication
 * ruling, clone 7): same audited save — version + reason + draft values,
 * audited toast, close and clear the draft on success. Each section keeps
 * its own mutation, testid, title and draft shape.
 */
function SettingsReasonDialog({ testid, title, mutation, version, cur, onClose }: {
  testid: string;
  title: string;
  mutation: {
    isPending: boolean; isError: boolean; error: unknown;
    mutate: (vars: never, opts: { onSuccess: () => void }) => void;
  };
  version: number;
  cur: Record<string, boolean | number>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  return (
    <FormDialog open onClose={onClose} testid={testid}
      title={title} busy={mutation.isPending}
      error={mutation.isError ? errText(mutation.error, t) : null}
      onSubmit={(reason) => mutation.mutate(
        { version, reason, ...cur } as never,
        { onSuccess: () => { toast(t('settings.audited')); onClose(); } })} />
  );
}

export function Day0Wizard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDay0();
  const record = useRecordDay0Step();
  const complete = useCompleteDay0();
  const setSettings = useSetDay0Settings();
  const [pick, setPick] = useState<{ step: string; status: Day0StepStatus } | null>(null);
  const [completing, setCompleting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, boolean> | null>(null);
  useUnsavedGuard({ scope: 'settings', dirty: draft !== null, label: t('day0.title') });
  if (!q.data) return <section className="card p-4" data-testid="page-day0"><QueryFallback queries={[q]} testid="day0-loading" /></section>;
  const { settings, steps, completed_at } = q.data;
  const done = steps.filter((s) => s.status === 'done').length;
  const cur = draft ?? {
    enabled: settings.enabled, show_banner: settings.show_banner,
    require_positions: settings.require_positions, require_connectors: settings.require_connectors,
    require_initial_data: settings.require_initial_data,
    allow_skip_optional: settings.allow_skip_optional, require_reason: settings.require_reason,
  };
  const bool = (key: string) => (
    <label key={key} className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={`day0-set-${key}`} checked={!!cur[key]}
        onChange={(e) => setDraft({ ...cur, [key]: e.target.checked })} />
      {t(`day0.set_${key}`)}
    </label>
  );
  return (
    <section className="space-y-4" data-testid="page-day0">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('day0.title')}</h2>
        <p className="text-sm text-mute">{t('day0.note')}</p>
        <p className="text-sm" data-testid="day0-progress">
          {t('day0.progress', { done, total: steps.length })}
          {completed_at ? ` · ${t('day0.completed')}` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-accent" data-testid="day0-complete" disabled={!!completed_at}
            onClick={() => setCompleting(true)}>{t('day0.complete')}</button>
          <Link className="btn" to="/audit" data-testid="day0-audit-link">{t('day0.audit_link')}</Link>
        </div>
      </header>

      <div className="card space-y-3 p-4" data-testid="day0-settings">
        <h3 className="font-semibold">{t('day0.settings')}</h3>
        <div className="flex flex-wrap gap-4">
          {['enabled', 'show_banner', 'require_positions', 'require_connectors',
            'require_initial_data', 'allow_skip_optional', 'require_reason'].map(bool)}
        </div>
        <button className="btn" data-testid="day0-settings-save" onClick={() => setSettingsOpen(true)}>
          {t('common.save')}
        </button>
      </div>

      <ol className="grid gap-3 md:grid-cols-2">
        {steps.map((s) => (
          <li key={s.step} className="card space-y-2 p-4" data-testid={`day0-step-${s.step}`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">{t(`day0.step_${s.step}`)}</h3>
              <span className="rounded bg-card2 px-1.5 py-0.5 text-xs">
                {t(`day0.status_${s.status}`)}{s.required ? ` · ${t('day0.required')}` : ` · ${t('day0.optional')}`}
              </span>
            </div>
            <p className="text-sm text-mute">{t(`day0.step_${s.step}_note`)}</p>
            <p className="text-xs" data-testid={`day0-verify-${s.step}`}>
              {t(`day0.verify_${s.verify.state}`)}: {s.verify.detail}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link className="btn" to={s.link} data-testid={`day0-open-${s.step}`}>{t('day0.open_screen')}</Link>
              {s.step !== 'activation' && (
                <>
                  <button className="btn btn-accent" data-testid={`day0-done-${s.step}`}
                    onClick={() => setPick({ step: s.step, status: 'done' })}>{t('day0.mark_done')}</button>
                  {!s.required && (
                    <button className="btn" data-testid={`day0-skip-${s.step}`}
                      onClick={() => setPick({ step: s.step, status: 'skipped' })}>{t('day0.skip')}</button>
                  )}
                  {s.status !== 'pending' && (
                    <button className="btn" data-testid={`day0-reopen-${s.step}`}
                      onClick={() => setPick({ step: s.step, status: 'pending' })}>{t('day0.reopen')}</button>
                  )}
                </>
              )}
            </div>
          </li>
        ))}
      </ol>

      {pick && (
        <FormDialog open onClose={() => setPick(null)} testid="day0-step-dialog"
          title={t(`day0.step_${pick.step}`)} busy={record.isPending}
          error={record.isError ? errText(record.error, t) : null}
          onSubmit={(reason) => record.mutate({ ...pick, reason },
            { onSuccess: () => { toast(t('settings.audited')); setPick(null); } })} />
      )}
      {completing && (
        <FormDialog open onClose={() => setCompleting(false)} testid="day0-complete-dialog"
          title={t('day0.complete')} busy={complete.isPending}
          error={complete.isError ? errText(complete.error, t) : null}
          onSubmit={(reason) => complete.mutate({ reason },
            { onSuccess: () => { toast(t('settings.audited')); setCompleting(false); } })} />
      )}
      {settingsOpen && (
        <SettingsReasonDialog testid="day0-settings-dialog" title={t('day0.settings')}
          mutation={setSettings} version={settings.version} cur={cur}
          onClose={() => { setSettingsOpen(false); setDraft(null); }} />
      )}
    </section>
  );
}

export function SectorBlueprints() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useBlueprints();
  const apply = useApplyBlueprint();
  const act = useBlueprintInstanceAction();
  const setSettings = useSetBlueprintSettings();
  const ar = i18n.language === 'ar';
  const [pick, setPick] = useState<SectorBlueprint | null>(null);
  const [params, setParams] = useState<BlueprintParams>({
    instance_code: '', register_key: null, idle_days: 7, report_every_hours: 168,
    audience_module: null, enabled_on_apply: false,
  });
  const [preview, setPreview] = useState<BlueprintPreview | null>(null);
  const [previewErr, setPreviewErr] = useState(false);
  const [applying, setApplying] = useState(false);
  const [instancePick, setInstancePick] = useState<{ id: string; action: 'enable' | 'disable' | 'delete'; version: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, boolean | number> | null>(null);
  const paramsEdited = pick !== null && (params.instance_code !== pick.id.slice(0, 40)
    || params.register_key !== null || params.idle_days !== 7
    || params.report_every_hours !== 168 || params.audience_module !== null);
  useUnsavedGuard({ scope: 'settings', dirty: draft !== null || paramsEdited, label: t('blueprints.title') });
  if (!q.data) return <section className="card p-4" data-testid="page-blueprints"><QueryFallback queries={[q]} testid="bp-loading" /></section>;
  const { settings, blueprints, registers, instances } = q.data;
  const cur = draft ?? {
    enabled: settings.enabled, require_preview: settings.require_preview,
    allow_register_rules: settings.allow_register_rules, max_instances: settings.max_instances,
    default_enabled_on_apply: settings.default_enabled_on_apply, allow_delete: settings.allow_delete,
  };
  const choose = (b: SectorBlueprint) => {
    setPick(b); setPreview(null); setPreviewErr(false);
    setParams({
      instance_code: b.id.slice(0, 40), register_key: null, idle_days: 7,
      report_every_hours: 168, audience_module: null,
      enabled_on_apply: settings.default_enabled_on_apply,
    });
  };
  const runPreview = async () => {
    if (!pick) return;
    setPreviewErr(false);
    try { setPreview(await previewBlueprint(pick.id, params)); } catch { setPreviewErr(true); }
  };
  return (
    <section className="space-y-4" data-testid="page-blueprints">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('blueprints.title')}</h2>
        <p className="text-sm text-mute">{t('blueprints.note')}</p>
        <Link className="text-xs underline" to="/audit" data-testid="bp-audit-link">{t('blueprints.audit_link')}</Link>
      </header>

      <div className="card space-y-3 p-4" data-testid="bp-settings">
        <h3 className="font-semibold">{t('blueprints.settings')}</h3>
        <div className="flex flex-wrap gap-4">
          {['enabled', 'require_preview', 'allow_register_rules', 'default_enabled_on_apply', 'allow_delete'].map((key) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`bp-set-${key}`} checked={!!cur[key]}
                onChange={(e) => setDraft({ ...cur, [key]: e.target.checked })} />
              {t(`blueprints.set_${key}`)}
            </label>
          ))}
          <label className="text-sm">
            <span className="font-semibold">{t('blueprints.set_max_instances')}</span>
            <input type="number" className="input ms-2 w-24" data-testid="bp-set-max_instances"
              min={1} max={500} value={Number(cur.max_instances)}
              onChange={(e) => setDraft({ ...cur, max_instances: Number(e.target.value) })} />
          </label>
        </div>
        <button className="btn" data-testid="bp-settings-save" onClick={() => setSettingsOpen(true)}>{t('common.save')}</button>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{t('blueprints.catalogue')}</h3>
        <ul className="grid gap-3 md:grid-cols-2">
          {blueprints.map((b) => (
            <li key={b.id} className="rounded-lg border border-dashed border-line p-3" data-testid={`bp-${b.id}`}>
              <p className="text-xs text-mute">{ar ? b.sector_ar : b.sector_en}</p>
              <p className="font-semibold">{ar ? b.name_ar : b.name_en}</p>
              <p className="text-sm text-mute">{ar ? b.description_ar : b.description_en}</p>
              <ul className="mt-1 list-disc ps-4 text-xs">
                {b.rules.map((r) => (
                  <li key={r.suffix}>{t(`blueprints.kind_${r.kind}`)}: {ar ? r.name_ar : r.name_en}</li>
                ))}
              </ul>
              <button className="btn btn-accent mt-2" data-testid={`bp-use-${b.id}`}
                disabled={!settings.enabled} onClick={() => choose(b)}>{t('blueprints.use')}</button>
            </li>
          ))}
        </ul>
        {!settings.enabled && <p className="text-sm text-mute" data-testid="bp-off">{t('blueprints.off_note')}</p>}
      </div>

      {pick && (
        <div className="card space-y-3 p-4" data-testid="bp-apply-card">
          <h3 className="font-semibold">{ar ? pick.name_ar : pick.name_en}</h3>
          <div className="flex flex-wrap gap-4">
            <label className="text-sm">
              <span className="font-semibold">{t('blueprints.instance_code')}</span>
              <input className="input ms-2" data-testid="bp-instance-code" value={params.instance_code}
                onChange={(e) => { setParams({ ...params, instance_code: e.target.value }); setPreview(null); }} />
            </label>
            {pick.needs_register && (
              <label className="text-sm">
                <span className="font-semibold">{t('blueprints.register')}</span>
                <select className="input ms-2" data-testid="bp-register" value={params.register_key ?? ''}
                  onChange={(e) => { setParams({ ...params, register_key: e.target.value || null }); setPreview(null); }}>
                  <option value="">{t('blueprints.pick_register')}</option>
                  {registers.map((r) => (
                    <option key={r.register_key} value={r.register_key}>
                      {ar && r.name_ar ? r.name_ar : r.name_en}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-sm">
              <span className="font-semibold">{t('blueprints.idle_days')}</span>
              <input type="number" className="input ms-2 w-24" data-testid="bp-idle-days" min={1} max={365}
                value={params.idle_days}
                onChange={(e) => { setParams({ ...params, idle_days: Number(e.target.value) }); setPreview(null); }} />
            </label>
            <label className="text-sm">
              <span className="font-semibold">{t('blueprints.report_every_hours')}</span>
              <input type="number" className="input ms-2 w-24" data-testid="bp-report-hours" min={1} max={720}
                value={params.report_every_hours}
                onChange={(e) => { setParams({ ...params, report_every_hours: Number(e.target.value) }); setPreview(null); }} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="bp-enabled-on-apply" checked={params.enabled_on_apply}
                onChange={(e) => { setParams({ ...params, enabled_on_apply: e.target.checked }); setPreview(null); }} />
              {t('blueprints.enabled_on_apply')}
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn" data-testid="bp-preview" onClick={() => void runPreview()}>{t('blueprints.preview')}</button>
            <button className="btn btn-accent" data-testid="bp-apply"
              disabled={!preview?.valid} onClick={() => setApplying(true)}>{t('blueprints.apply')}</button>
          </div>
          {previewErr && <p className="text-sm text-danger" role="alert">{t('blueprints.preview_failed')}</p>}
          {preview && (
            <div className="text-sm" data-testid="bp-preview-out">
              <p>{preview.valid
                ? t('blueprints.preview_valid', { count: preview.rule_count })
                : t('blueprints.preview_invalid')}</p>
              <ul className="list-disc ps-4">
                {preview.flows.map((f) => (
                  <li key={f.code}>{t(`blueprints.kind_${f.blueprint_rule_kind}`)}: {ar ? f.name_ar : f.name_en} ({f.code})</li>
                ))}
              </ul>
              {preview.collisions.length > 0 && (
                <p className="text-danger">{t('blueprints.collisions')}: {preview.collisions.join(', ')}</p>
              )}
              {preview.errors.map((e, i) => <p key={i} className="text-danger">{e.path}: {e.message}</p>)}
            </div>
          )}
        </div>
      )}

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{t('blueprints.instances')}</h3>
        {instances.length === 0 && <p className="text-sm text-mute" data-testid="bp-no-instances">{t('blueprints.no_instances')}</p>}
        <ul className="grid gap-3 md:grid-cols-2">
          {instances.map((x) => (
            <li key={x.id} className="rounded-lg border border-line p-3" data-testid={`bp-instance-${x.instance_code}`}>
              <p className="font-semibold">{x.instance_code}</p>
              <p className="text-xs text-mute">{x.blueprint_id} · {t(`blueprints.status_${x.status}`)}</p>
              <ul className="mt-1 list-disc ps-4 text-xs">
                {x.flows.map((f) => (
                  <li key={f.id}>{ar ? f.name_ar : f.name_en} — {f.enabled ? t('blueprints.on') : t('blueprints.off')}</li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap gap-2">
                {x.status === 'disabled'
                  ? <button className="btn" data-testid={`bp-enable-${x.instance_code}`}
                      onClick={() => setInstancePick({ id: x.id, action: 'enable', version: x.version })}>{t('blueprints.enable')}</button>
                  : <button className="btn" data-testid={`bp-disable-${x.instance_code}`}
                      onClick={() => setInstancePick({ id: x.id, action: 'disable', version: x.version })}>{t('blueprints.disable')}</button>}
                <button className="btn" data-testid={`bp-delete-${x.instance_code}`}
                  onClick={() => setInstancePick({ id: x.id, action: 'delete', version: x.version })}>{t('blueprints.delete')}</button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {applying && pick && (
        <FormDialog open onClose={() => setApplying(false)} testid="bp-apply-dialog"
          title={ar ? pick.name_ar : pick.name_en} busy={apply.isPending}
          error={apply.isError ? errText(apply.error, t) : null}
          onSubmit={(reason) => apply.mutate(
            { blueprint_id: pick.id, params, previewed: !!preview, reason },
            { onSuccess: () => { toast(t('settings.audited')); setApplying(false); setPick(null); setPreview(null); } })} />
      )}
      {instancePick && (
        <FormDialog open onClose={() => setInstancePick(null)} testid="bp-instance-dialog"
          title={t(`blueprints.${instancePick.action}`)} busy={act.isPending}
          error={act.isError ? errText(act.error, t) : null}
          onSubmit={(reason) => act.mutate({ ...instancePick, reason },
            { onSuccess: () => { toast(t('settings.audited')); setInstancePick(null); } })} />
      )}
      {settingsOpen && (
        <SettingsReasonDialog testid="bp-settings-dialog" title={t('blueprints.settings')}
          mutation={setSettings} version={settings.version} cur={cur}
          onClose={() => { setSettingsOpen(false); setDraft(null); }} />
      )}
    </section>
  );
}
