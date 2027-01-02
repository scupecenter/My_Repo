import { useState } from 'react';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { Avatar } from '@/components/Avatar';
import { Link } from 'react-router-dom';
import { DisplayExtrasCard } from '@/components/DisplayExtrasCard';
import { errText, FormDialog } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria, fieldErrorId } from '@/lib/fields';
import { INBOX_TABS } from '@/lib/inboxPriority';
import { FieldErr } from './Calendar';
import { NAV_GADGET_KEYS, useNavGadgets } from '@/lib/navGadgets';
import { HomeScreenCard } from './HomeScreenCard';
import { ConfirmationsCard } from './ConfirmationsCard';
import { Switch, Select } from '@/components/ui';

const INBOX_KINDS = ['mention', 'followed_change', 'task_assigned', 'task_returned', 'task_rejected', 'task_approved', 'approval_due', 'reassigned', 'absence_alert', 'idle_task_alert', 'no_holder', 'system'] as const;

const SAMPLE = ['Demo Person A', 'سالم المصراتي', 'Demo Person B', 'خالد الزاوي', 'Demo CW Team'];

/**
 * Administration > Settings > Screens > Interface (migration 0280): the interface features in one place. Now: generated avatars (style, shape, palette, in lists)
 * and the "New" badge (on or off, how many days). Later features add their own section here. Saved by a System Admin or an all-regions delegate of
 * admin.settings, with a reason, If-Match and an audit row (before and after). The preview draws the choice before it is saved.
 */
export function InterfaceSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [gadgets, setGadgets] = useNavGadgets();
  const [f, setF] = useState<UiFeatures | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="ui-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const v: UiFeatures = f ?? { ...UI_FEATURES_SEED, ...q.data.sections };
  const set = <K extends keyof UiFeatures>(k: K, patch: Partial<UiFeatures[K]>) => setF({ ...v, [k]: { ...v[k], ...patch } });
  const radio = <T extends string>(name: string, values: readonly T[], cur: T, on: (x: T) => void) => (
    <fieldset className="space-y-1" disabled={!can} aria-describedby={errs[`/sections/avatars/${name}`] ? fieldErrorId(`/sections/avatars/${name}`) : undefined}>
      <legend className="text-sm font-semibold">{t(`ui.av_${name}`)}</legend>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t(`ui.av_${name}`)}>
        {values.map((x) => <button key={x} type="button" role="radio" aria-checked={cur === x} data-testid={`ui-av-${name}-${x}`} onClick={() => on(x)} className={`btn px-2 py-1 text-xs ${cur === x ? 'bg-accentSoft text-accentText' : ''}`}>{t(`ui.av_${name}_${x}`, { defaultValue: `ui.av_${name}_${x}` })}</button>)}
      </div>
      <FieldErr errs={errs} path={`/sections/avatars/${name}`} />
    </fieldset>
  );
  return (
    <div className="space-y-4" data-testid="page-ui-settings">
      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-bold">{t('ui.avatars_title')}</h2>
          <SaveModelNote model="button" />
          <p className="text-sm text-mute">{t('ui.avatars_note')}</p>
        </div>
        {radio('style', ['gradient', 'geometric', 'initials', 'none'] as const, v.avatars.style, (x) => set('avatars', { style: x }))}
        {radio('shape', ['circle', 'rounded'] as const, v.avatars.shape, (x) => set('avatars', { shape: x }))}
        {radio('palette', ['varied', 'brand'] as const, v.avatars.palette, (x) => set('avatars', { palette: x }))}
        <SwitchRow label={t('ui.av_in_lists')} checked={v.avatars.in_lists} disabled={!can} testid="ui-av-in-lists" def={UI_FEATURES_SEED.avatars.in_lists} onChange={(on) => set('avatars', { in_lists: on })} />
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3" data-testid="ui-av-preview" aria-label={t('ui.preview')}>
          {SAMPLE.map((n) => (
            <span key={n} className="inline-flex items-center gap-2 text-sm">
              <Avatar name={n} size="md" config={v.avatars} />{n}
            </span>
          ))}
        </div>
      </section>
      <section className="card space-y-3 p-4">
        <div>
          <h2 className="font-bold">{t('ui.new_title')}</h2>
          <p className="text-sm text-mute">{t('ui.new_note')}</p>
        </div>
        <SwitchRow label={t('ui.new_enabled')} checked={v.new_badge.enabled} disabled={!can} testid="ui-new-enabled" def={UI_FEATURES_SEED.new_badge.enabled} onChange={(on) => set('new_badge', { enabled: on })} />
        <label className="block text-sm font-semibold">{t('ui.new_days')}
          <input type="number" min={1} max={90} disabled={!can || !v.new_badge.enabled} className="input mt-1 w-28 font-normal" data-testid="ui-new-days" value={v.new_badge.days}
            onChange={(e) => set('new_badge', { days: e.target.value === '' ? 0 : Number(e.target.value) })}  {...fieldAria(errs, '/sections/new_badge/days')}/>
          <span className="block text-xs font-normal text-mute">{t('rules.range', { min: 1, max: 90 })}</span>
          <FieldErr errs={errs} path="/sections/new_badge/days" />
        </label>
        <p className="flex items-center gap-2 text-sm" data-testid="ui-new-preview"><span className="chip bg-accentSoft px-1.5 py-0 text-[10px] uppercase tracking-wide text-accentText">{t('ui.new')}</span><span className="text-mute">{t('ui.new_preview')}</span></p>
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-inbox">
        <div>
          <h2 className="font-bold">{t('ui.inbox_title')}</h2>
          <p className="text-sm text-mute">{t('ui.inbox_note')}</p>
        </div>
        <SwitchRow label={t('ui.inbox_tabs')} checked={v.inbox.tabs_enabled} disabled={!can} testid="ui-inbox-tabs" def={UI_FEATURES_SEED.inbox.tabs_enabled} onChange={(on) => set('inbox', { tabs_enabled: on })} />
        <label className="block text-sm font-semibold">{t('ui.inbox_default_tab')}
          <Select className="input mt-1 w-auto font-normal" disabled={!can || !v.inbox.tabs_enabled} data-testid="ui-inbox-default" value={v.inbox.default_tab} onChange={(e) => set('inbox', { default_tab: e.target.value as UiFeatures['inbox']['default_tab'] })} {...fieldAria(errs, '/sections/inbox/default_tab')}>
            {INBOX_TABS.map((x) => <option key={x} value={x}>{t(`inbox.tab_${x}`)}</option>)}
          </Select>
          <FieldErr errs={errs} path="/sections/inbox/default_tab" />
        </label>
        <fieldset className="space-y-1" disabled={!can} aria-describedby={errs['/sections/inbox/priority_kinds'] ? fieldErrorId('/sections/inbox/priority_kinds') : undefined}>
          <legend className="text-sm font-semibold">{t('ui.inbox_priority_kinds')}</legend>
          <p className="text-xs text-mute">{t('ui.inbox_priority_note')}</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {INBOX_KINDS.map((k) => (
              <Switch label={<>{t(`inbox.kind_${k}`)}</>} data-testid={`ui-inbox-kind-${k}`} checked={v.inbox.priority_kinds.includes(k)} onChange={(e) => set('inbox', { priority_kinds: e.target.checked ? [...v.inbox.priority_kinds, k] : v.inbox.priority_kinds.filter((x) => x !== k) })} />
            ))}
          </div>
          <FieldErr errs={errs} path="/sections/inbox/priority_kinds" />
        </fieldset>
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-panel">
        <div>
          <h2 className="font-bold">{t('ui.panel_title')}</h2>
          <p className="text-sm text-mute">{t('ui.panel_note')}</p>
        </div>
        <label className="block text-sm font-semibold">{t('ui.panel_mode')}
          <Select className="input mt-1 w-auto font-normal" disabled={!can} data-testid="ui-panel-mode" value={v.panel.mode} onChange={(e) => set('panel', { mode: e.target.value as UiFeatures['panel']['mode'] })} {...fieldAria(errs, '/sections/panel/mode')}>
            {(['popover', 'side_panel'] as const).map((x) => <option key={x} value={x}>{t(`ui.panel_mode_${x}`)}</option>)}
          </Select>
          <FieldErr errs={errs} path="/sections/panel/mode" />
        </label>
        <label className="block text-sm font-semibold">{t('ui.panel_width')}
          <Select className="input mt-1 w-auto font-normal" disabled={!can || v.panel.mode !== 'side_panel'} data-testid="ui-panel-width" value={v.panel.width} onChange={(e) => set('panel', { width: e.target.value as UiFeatures['panel']['width'] })} {...fieldAria(errs, '/sections/panel/width')}>
            {(['narrow', 'medium', 'wide'] as const).map((x) => <option key={x} value={x}>{t(`ui.panel_width_${x}`)}</option>)}
          </Select>
          <FieldErr errs={errs} path="/sections/panel/width" />
        </label>
        <SwitchRow label={t('ui.panel_tabs')} checked={v.panel.show_tabs} disabled={!can || v.panel.mode !== 'side_panel'} testid="ui-panel-tabs" def={UI_FEATURES_SEED.panel.show_tabs} onChange={(on) => set('panel', { show_tabs: on })} />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-guard">
        <div>
          <h2 className="font-bold">{t('ui.guard_title')}</h2>
          <p className="text-sm text-mute">{t('ui.guard_note')}</p>
        </div>
        <SwitchRow label={t('ui.guard_enabled')} checked={v.unsaved_guard.enabled} disabled={!can} testid="ui-guard-enabled" def={UI_FEATURES_SEED.unsaved_guard.enabled} onChange={(on) => set('unsaved_guard', { enabled: on })} />
        <div className="grid gap-1 sm:grid-cols-2">
          {(['settings', 'dialogs', 'drawers', 'inline', 'composers', 'navigation', 'pages'] as const).map((k) => (
            <SwitchRow key={k} label={t(`ui.guard_${k}`)} hint={t(`ui.guard_${k}_hint`)} checked={v.unsaved_guard[k]} disabled={!can || !v.unsaved_guard.enabled} testid={`ui-guard-${k}`} def={UI_FEATURES_SEED.unsaved_guard[k]} onChange={(on) => set('unsaved_guard', { [k]: on })} />
          ))}
        </div>
        <FieldErr errs={errs} path="/sections/unsaved_guard" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-view-pills">
        <div>
          <h2 className="font-bold">{t('ui.pills_title')}</h2>
          <p className="text-sm text-mute">{t('ui.pills_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} data-testid="ui-pills-enabled" checked={v.view_pills.enabled} onChange={(e) => set('view_pills', { enabled: e.target.checked })}  {...fieldAria(errs, '/sections/view_pills')}/>{t('ui.pills_enabled')}</label>
        <FieldErr errs={errs} path="/sections/view_pills" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-derived-dates">
        <div>
          <h2 className="font-bold">{t('ui.dd_title')}</h2>
          <p className="text-sm text-mute">{t('ui.dd_note')}</p>
        </div>
        {(['warranty_end', 'equipment_next_due', 'template_tokens'] as const).map((k) => (
          <label key={k} className="flex items-start gap-2 text-sm font-semibold" title={t(`ui.dd_${k}_hint`)}>
            <input type="checkbox" disabled={!can} data-testid={`ui-dd-${k}`} checked={v.derived_dates?.[k] === true} onChange={(e) => set('derived_dates', { [k]: e.target.checked })} />
            <span>{t(`ui.dd_${k}`)}<span className="block text-xs font-normal text-mute">{t(`ui.dd_${k}_hint`)}</span></span>
          </label>
        ))}
        <label className="block text-sm font-semibold" title={t('ui.dd_interval_hint')}>{t('ui.dd_interval')}
          <input type="number" min={1} max={120} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-dd-interval" value={v.derived_dates?.equipment_interval_months ?? 12}
            onChange={(e) => set('derived_dates', { equipment_interval_months: Number(e.target.value) })}  {...fieldAria(errs, '/sections/derived_dates/equipment_interval_months')}/>
          <span className="block text-xs font-normal text-mute">{t('ui.dd_interval_hint')}</span>
          <FieldErr errs={errs} path="/sections/derived_dates/equipment_interval_months" />
        </label>
        <FieldErr errs={errs} path="/sections/derived_dates" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-contractor-watch">
        <div>
          <h2 className="font-bold">{t('ui.cw_title')}</h2>
          <p className="text-sm text-mute">{t('ui.cw_note')}</p>
        </div>
        {([['enabled', 'cw_enabled'], ['include_expiring', 'cw_expiring'], ['include_missing', 'cw_missing'], ['show_ok', 'cw_show_ok']] as const).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid={`ui-cw-${k}`} checked={v.contractor_watch?.[k] !== false && (k !== 'show_ok' || v.contractor_watch?.show_ok === true)} onChange={(e) => set('contractor_watch', { ...v.contractor_watch, [k]: e.target.checked })} />{t(`ui.${label}`)}</label>
        ))}
        <label className="block text-sm font-semibold">{t('ui.cw_min_score')}
          <input type="number" min={0} max={100} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-cw-min-score" value={v.contractor_watch?.min_score ?? 60} onChange={(e) => set('contractor_watch', { ...v.contractor_watch, min_score: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
        </label>
        <label className="block text-sm font-semibold">{t('ui.cw_min_late')}
          <input type="number" min={0} max={1000} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-cw-min-late" value={v.contractor_watch?.min_late_tasks ?? 3} onChange={(e) => set('contractor_watch', { ...v.contractor_watch, min_late_tasks: Math.min(1000, Math.max(0, Math.round(Number(e.target.value) || 0))) })}  {...fieldAria(errs, '/sections/contractor_watch')}/>
        </label>
        <FieldErr errs={errs} path="/sections/contractor_watch" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-comment-engine">
        <div>
          <h2 className="font-bold">{t('ui.ce_title')}</h2>
          <p className="text-sm text-mute">{t('ui.ce_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="ui-ce-enabled" checked={v.comment_engine?.enabled === true} onChange={(e) => set('comment_engine', { enabled: e.target.checked })}  {...fieldAria(errs, '/sections/comment_engine')}/>
          {t('ui.ce_enabled')}
        </label>
        <FieldErr errs={errs} path="/sections/comment_engine" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-triage">
        <div>
          <h2 className="font-bold">{t('ui.triage_title')}</h2>
          <p className="text-sm text-mute">{t('ui.triage_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-triage-keys" checked={v.triage?.keys !== false} onChange={(e) => set('triage', { ...v.triage, keys: e.target.checked })} />{t('ui.triage_keys')}</label>
        <label className="block text-sm font-semibold">{t('ui.triage_later')}
          <Select className="input mt-1 w-auto font-normal" disabled={!can} data-testid="ui-triage-later" value={v.triage?.later ?? 'tomorrow'} onChange={(e) => set('triage', { ...v.triage, later: e.target.value as 'tomorrow' | 'next_sunday' | 'in_a_week' })}>
            {(['tomorrow', 'next_sunday', 'in_a_week'] as const).map((w) => <option key={w} value={w}>{t(`inbox.snooze_${w}`)}</option>)}
          </Select>
        </label>
        <label className="block text-sm font-semibold">{t('ui.triage_group')}
          <Select className="input mt-1 w-auto font-normal" disabled={!can} data-testid="ui-triage-group" value={v.triage?.group ?? 'none'} onChange={(e) => set('triage', { ...v.triage, group: e.target.value as 'none' | 'record' | 'kind' })}>
            {(['none', 'record', 'kind'] as const).map((w) => <option key={w} value={w}>{t(`inbox.group_${w}`)}</option>)}
          </Select>
        </label>
        <label className="block text-sm font-semibold">{t('ui.triage_bulk_confirm')}
          <input type="number" min={2} max={500} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-triage-bulk-confirm" value={v.triage?.bulk_confirm ?? 20} onChange={(e) => set('triage', { ...v.triage, bulk_confirm: Math.min(500, Math.max(2, Number(e.target.value) || 20)) })}  {...fieldAria(errs, '/sections/triage')}/>
        </label>
        <FieldErr errs={errs} path="/sections/triage" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-notify-bundle">
        <div>
          <h2 className="font-bold">{t('ui.nb_title')}</h2>
          <p className="text-sm text-mute">{t('ui.nb_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-nb-enabled" checked={v.notify_bundle?.enabled === true} onChange={(e) => set('notify_bundle', { ...v.notify_bundle, enabled: e.target.checked })} />{t('ui.nb_enabled')}</label>
        <label className="block text-sm font-semibold">{t('ui.nb_min_count')}
          <input type="number" min={2} max={20} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-nb-min-count" value={v.notify_bundle?.min_count ?? 3} onChange={(e) => set('notify_bundle', { ...v.notify_bundle, min_count: Math.min(20, Math.max(2, Math.trunc(Number(e.target.value) || 3))) })} />
        </label>
        <label className="block text-sm font-semibold">{t('ui.nb_window')}
          <input type="number" min={1} max={168} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-nb-window" value={v.notify_bundle?.window_hours ?? 24} onChange={(e) => set('notify_bundle', { ...v.notify_bundle, window_hours: Math.min(168, Math.max(1, Math.trunc(Number(e.target.value) || 24))) })} />
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-nb-mark-all" checked={v.notify_bundle?.mark_all_on_open !== false} onChange={(e) => set('notify_bundle', { ...v.notify_bundle, mark_all_on_open: e.target.checked })}  {...fieldAria(errs, '/sections/notify_bundle')}/>{t('ui.nb_mark_all')}</label>
        <FieldErr errs={errs} path="/sections/notify_bundle" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-cpm">
        <div>
          <h2 className="font-bold">{t('ui.cpm_title')}</h2>
          <p className="text-sm text-mute">{t('ui.cpm_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-cpm-enabled" checked={v.cpm?.enabled !== false} onChange={(e) => set('cpm', { ...v.cpm, enabled: e.target.checked })} />{t('ui.cpm_enabled')}</label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-cpm-show-float" checked={v.cpm?.show_float !== false} onChange={(e) => set('cpm', { ...v.cpm, show_float: e.target.checked })} />{t('ui.cpm_show_float')}</label>
        <label className="block text-sm font-semibold">{t('ui.cpm_deadline')}
          <Select className="input mt-1 w-auto font-normal" disabled={!can} data-testid="ui-cpm-deadline" value={v.cpm?.deadline ?? 'baseline'} onChange={(e) => set('cpm', { ...v.cpm, deadline: e.target.value as 'baseline' | 'none' })}>
            {(['baseline', 'none'] as const).map((w) => <option key={w} value={w}>{t(`ui.cpm_deadline_${w}`)}</option>)}
          </Select>
        </label>
        <label className="block text-sm font-semibold">{t('ui.cpm_offset')}
          <input type="number" min={-365} max={365} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-cpm-offset" value={v.cpm?.deadline_offset_days ?? 0} onChange={(e) => set('cpm', { ...v.cpm, deadline_offset_days: Math.min(365, Math.max(-365, Math.trunc(Number(e.target.value) || 0))) })} />
        </label>
        <label className="block text-sm font-semibold">{t('ui.cpm_near')}
          <input type="number" min={0} max={90} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-cpm-near" value={v.cpm?.near_days ?? 5} onChange={(e) => set('cpm', { ...v.cpm, near_days: Math.min(90, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })} />
        </label>
        <label className="block text-sm font-semibold">{t('ui.cpm_min_duration')}
          <input type="number" min={0} max={30} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-cpm-min-duration" value={v.cpm?.min_duration_days ?? 0} onChange={(e) => set('cpm', { ...v.cpm, min_duration_days: Math.min(30, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })}  {...fieldAria(errs, '/sections/cpm')}/>
        </label>
        <FieldErr errs={errs} path="/sections/cpm" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-whatif">
        <div>
          <h2 className="font-bold">{t('ui.whatif_title')}</h2>
          <p className="text-sm text-mute">{t('ui.whatif_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-whatif-enabled" checked={v.whatif?.enabled === true} onChange={(e) => set('whatif', { ...v.whatif, enabled: e.target.checked })} />{t('ui.whatif_enabled')}</label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-whatif-float" checked={v.whatif?.show_float_impact === true} onChange={(e) => set('whatif', { ...v.whatif, show_float_impact: e.target.checked })} />{t('ui.whatif_float')}</label>
        <label className="block text-sm font-semibold">{t('ui.whatif_max_delta')}
          <input type="number" min={1} max={3650} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-whatif-max-delta" value={v.whatif?.max_delta_days ?? 365} onChange={(e) => set('whatif', { ...v.whatif, max_delta_days: Math.min(3650, Math.max(1, Math.trunc(Number(e.target.value) || 365))) })} />
        </label>
        <label className="block text-sm font-semibold">{t('ui.whatif_max_moves')}
          <input type="number" min={1} max={50} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-whatif-max-moves" value={v.whatif?.max_moves ?? 5} onChange={(e) => set('whatif', { ...v.whatif, max_moves: Math.min(50, Math.max(1, Math.trunc(Number(e.target.value) || 5))) })}  {...fieldAria(errs, '/sections/whatif')}/>
        </label>
        <FieldErr errs={errs} path="/sections/whatif" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-field-first">
        <div>
          <h2 className="font-bold">{t('ui.ff_title')}</h2>
          <p className="text-sm text-mute">{t('ui.ff_note')}</p>
        </div>
        {(['tab_bar', 'pull_refresh', 'one_hand'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can || (k === 'one_hand' && !v.field_first?.tab_bar)} data-testid={`ui-ff-${k}`} checked={v.field_first?.[k] === true} onChange={(e) => set('field_first', { ...v.field_first, [k]: e.target.checked })} />{t(`ui.ff_${k}`)}</label>
        ))}
        <FieldErr errs={errs} path="/sections/field_first" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-gadgets">
        <div>
          <h2 className="font-bold">{t('ui.gadgets_title')}</h2>
          <p className="text-sm text-mute">{t('ui.gadgets_note')}</p>
        </div>
        <div className="grid gap-1 sm:grid-cols-2">
          {NAV_GADGET_KEYS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm" title={t(`ui.gadget_${k}_hint`)}><input type="checkbox" data-testid={`ui-gadget-${k}`} checked={gadgets[k]} onChange={(e) => setGadgets({ [k]: e.target.checked })} />{t(`ui.gadget_${k}`)}</label>
          ))}
        </div>
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-pmo-wbs">
        <div>
          <h2 className="font-bold">{t('ui.pmo_wbs_title')}</h2>
          <p className="text-sm text-mute">{t('ui.pmo_wbs_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-pmo-wbs-enabled" checked={v.pmo_wbs?.enabled === true} onChange={(e) => set('pmo_wbs', { ...v.pmo_wbs, enabled: e.target.checked })} />{t('ui.pmo_wbs_enabled')}</label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can || v.pmo_wbs?.enabled !== true} data-testid="ui-pmo-wbs-levelling" checked={v.pmo_wbs?.levelling_enabled !== false} onChange={(e) => set('pmo_wbs', { ...v.pmo_wbs, levelling_enabled: e.target.checked })} />{t('ui.pmo_wbs_levelling')}</label>
        <label className="block text-sm font-semibold">{t('ui.pmo_wbs_near')}
          <input type="number" min={0} max={30} className="input mt-1 w-28 font-normal" disabled={!can || v.pmo_wbs?.enabled !== true} data-testid="ui-pmo-wbs-near" value={v.pmo_wbs?.near_days ?? 5} onChange={(e) => set('pmo_wbs', { ...v.pmo_wbs, near_days: Number(e.target.value) })}  {...fieldAria(errs, '/sections/pmo_wbs/near_days')}/>
          <FieldErr errs={errs} path="/sections/pmo_wbs/near_days" />
        </label>
        <label className="block text-sm font-semibold">{t('ui.pmo_wbs_max_moves')}
          <input type="number" min={1} max={100} className="input mt-1 w-28 font-normal" disabled={!can || v.pmo_wbs?.enabled !== true} data-testid="ui-pmo-wbs-max-moves" value={v.pmo_wbs?.max_moves ?? 20} onChange={(e) => set('pmo_wbs', { ...v.pmo_wbs, max_moves: Number(e.target.value) })}  {...fieldAria(errs, '/sections/pmo_wbs/max_moves')}/>
          <FieldErr errs={errs} path="/sections/pmo_wbs/max_moves" />
        </label>
        <label className="block text-sm font-semibold">{t('ui.pmo_wbs_horizon')}
          <input type="number" min={1} max={26} className="input mt-1 w-28 font-normal" disabled={!can || v.pmo_wbs?.enabled !== true} data-testid="ui-pmo-wbs-horizon" value={v.pmo_wbs?.horizon_weeks ?? 12} onChange={(e) => set('pmo_wbs', { ...v.pmo_wbs, horizon_weeks: Number(e.target.value) })}  {...fieldAria(errs, '/sections/pmo_wbs/horizon_weeks')}/>
          <FieldErr errs={errs} path="/sections/pmo_wbs/horizon_weeks" />
        </label>
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-my-day">
        <div>
          <h2 className="font-bold">{t('ui.my_day_title')}</h2>
          <p className="text-sm text-mute">{t('ui.my_day_note')}</p>
        </div>
        <SwitchRow label={t('ui.my_day_enabled')} checked={v.my_day?.enabled !== false} disabled={!can} testid="ui-my-day-enabled" onChange={(on) => set('my_day', { ...v.my_day, enabled: on })} />
        <label className="block text-sm font-semibold">{t('ui.my_day_change_days')}
          <input type="number" min={1} max={30} className="input mt-1 w-28 font-normal" disabled={!can || v.my_day?.enabled === false} data-testid="ui-my-day-change-days" value={v.my_day?.change_days ?? 3} onChange={(e) => set('my_day', { ...v.my_day, change_days: Number(e.target.value) })}  {...fieldAria(errs, '/sections/my_day/change_days')}/>
          <FieldErr errs={errs} path="/sections/my_day/change_days" />
        </label>
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-calendar-feed">
        <div>
          <h2 className="font-bold">{t('ui.cf_title')}</h2>
          <p className="text-sm text-mute">{t('ui.cf_note')}</p>
        </div>
        {(['dlp_end', 'tool_calibration', 'meeting', 'field_trip', 'vehicle_due', 'pm_due'] as const).map((k) => (
          <label key={k} className="flex items-start gap-2 text-sm font-semibold" title={t(`ui.cf_${k}_hint`)}>
            <input type="checkbox" disabled={!can} data-testid={`ui-cf-${k}`} checked={v.calendar_feed?.[k] === true} onChange={(e) => set('calendar_feed', { [k]: e.target.checked })} />
            <span>{t(`ui.cf_${k}`)}<span className="block text-xs font-normal text-mute">{t(`ui.cf_${k}_hint`)}</span></span>
          </label>
        ))}
        <FieldErr errs={errs} path="/sections/calendar_feed" />
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-behaviour">
        <div>
          <h2 className="font-bold">{t('ui.behaviour_title')}</h2>
          <p className="text-sm text-mute">{t('ui.behaviour_note')}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['menu_seconds', 'presence_seconds', 'data_hub_seconds'] as const).map((k) => (
            <label key={k} className="block text-sm font-semibold">{t(`ui.poll_${k}`)}
              <input type="number" min={5} max={600} className="input mt-1 w-28 font-normal" disabled={!can} data-testid={`ui-poll-${k}`} value={v.polling?.[k] ?? ''} onChange={(e) => set('polling', { ...v.polling, [k]: Number(e.target.value) })}  {...fieldAria(errs, `/sections/polling/${k}`)}/>
              <FieldErr errs={errs} path={`/sections/polling/${k}`} />
            </label>
          ))}
        </div>
        <label className="block text-sm font-semibold">{t('ui.records_recent_max')}
          <input type="number" min={1} max={50} className="input mt-1 w-28 font-normal" disabled={!can} data-testid="ui-records-recent-max" value={v.records?.recent_max ?? ''} onChange={(e) => set('records', { ...v.records, recent_max: Number(e.target.value) })}  {...fieldAria(errs, '/sections/records/recent_max')}/>
          <FieldErr errs={errs} path="/sections/records/recent_max" />
        </label>
        {/* Site Hub lists are defined in Settings > Registers alone; this screen only links there. */}
        <p className="text-sm" data-testid="ui-site-hub-link">
          <span className="font-semibold">{t('ui.site_hub')}</span>{' '}
          <Link to="/admin/settings/registers/site-hub" className="text-accentText underline">{t('ui.site_hub_defined_in_registers')}</Link>
        </p>
        <fieldset className="border-0 p-0" disabled={!can}>
          <legend className="text-sm font-semibold">{t('ui.charts_tones')}</legend>
          <div className="mt-1 flex flex-wrap items-center gap-2" data-testid="ui-charts-tones">
            {(v.charts?.tones ?? []).map((c, i) => (
              <input key={i} type="color" aria-label={t('ui.charts_tone_n', { n: i + 1 })} data-testid={`ui-charts-tone-${i}`} value={c} className="h-8 w-10 cursor-pointer rounded border border-line p-0.5" onChange={(e) => set('charts', { tones: (v.charts?.tones ?? []).map((x, j) => (j === i ? e.target.value : x)) })}  {...fieldAria(errs, '/sections/charts/tones')}/>
            ))}
          </div>
          <FieldErr errs={errs} path="/sections/charts/tones" />
        </fieldset>
      </section>
      <section className="card space-y-3 p-4" data-testid="ui-field-defaults">
        <div>
          <h2 className="font-bold">{t('ui.fd_title')}</h2>
          <p className="text-sm text-mute">{t('ui.fd_note')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={!can} data-testid="ui-fd-enabled" checked={v.field_defaults?.enabled !== false} onChange={(e) => set('field_defaults', { ...v.field_defaults, enabled: e.target.checked })} />{t('ui.fd_enabled')}</label>
        <p className="text-xs text-mute">{t('ui.fd_hint')}</p>
        {/* Migration 10501 (C5-3): every toggle is present even while inactive, and off by default. */}
        {(['per_record_type', 'clear_fill_button', 'suggest_alternative', 'portfolio_inheritance', 'audit_applied'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} data-testid={`ui-fd-${k}`} checked={v.field_defaults?.[k] === true} onChange={(e) => set('field_defaults', { ...v.field_defaults, [k]: e.target.checked })} />{t(`ui.fd_${k}`)}</label>
        ))}
        <p className="text-xs text-mute">{t('ui.fd_chain_hint')}</p>
        <FieldErr errs={errs} path="/sections/field_defaults" />
      </section>
      <HomeScreenCard />
      <DisplayExtrasCard />
      <ConfirmationsCard />
      <UnsavedGuard scope="settings" dirty={!!f && can} needsReason label={t('ui.settings_title')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: v, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {q.data.updated_by && <p className="text-xs text-mute" data-testid="ui-updated">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="ui-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="ui-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="ui-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ui-dialog" title={t('ui.settings_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
