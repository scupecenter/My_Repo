import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import {
  useBoardPackSettings, useReportCustomSettings, useSaveBoardPackSettings, useSaveReportCustomSettings,
  type BoardPackSettings, type ReportCustomSettings,
} from '@/api/reports';
import { Select } from '@/components/ui/Select';

interface Entry { key: string; register: string; group: string; title_en: string; title_ar: string; group_by: string; default_view: string; enabled: boolean; sort_order: number }
interface Design { id: string; report_key: string; name: string; options: Record<string, unknown>; shared: boolean; mine: boolean }
const GROUPS = ['projects', 'procurement', 'quality', 'risk', 'warehouse', 'finance', 'equipment', 'communications'] as const;

/**
 * Settings > Data > Report catalogue: the complete Report Center settings in one clear bilingual
 * screen. An admin adds catalogue entries over the same report_key (register, group, bilingual
 * titles, grouping, default view), enables or disables them (off by default) and removes them;
 * saved designs are listed with their sharing switch (private by default, shared is read-only).
 * Admin chooses/activates/adds data only; every save carries a reason and is audited.
 * The same screen carries the board-pack settings (11619) and the customized-reports
 * and Ask-presence settings (11720) in full: every switch and limit the API accepts,
 * saved with a reason and If-Match under the settings-edit permission, audited server-side.
 */
export function ReportCatalogueSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['report-catalogue'], queryFn: () => api.get<{ items: Entry[] }>('/reports/catalogue') });
  const designs = useQuery({ queryKey: ['report-designs-settings'], queryFn: () => api.get<{ items: Design[] }>('/reports/designs') });
  const save = useMutation<Entry, ApiError, { entry: Entry; reason: string }>({
    mutationFn: ({ entry, reason }) => api.put('/reports/catalogue', { body: { ...entry, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['report-catalogue'] }),
  });
  const share = useMutation<Design, ApiError, Design>({
    mutationFn: (d) => api.put('/reports/designs', { body: { id: d.id, report_key: d.report_key, name: d.name, options: d.options, shared: !d.shared } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['report-designs-settings'] }),
  });
  const blank: Entry = { key: '', register: '', group: 'projects', title_en: '', title_ar: '', group_by: 'state', default_view: 'table', enabled: false, sort_order: 100 };
  const [form, setForm] = useState<Entry>(blank);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({
    scope: 'settings', needsReason: true, label: t('reportCatalogueSet.title'),
    dirty: JSON.stringify(form) !== JSON.stringify(blank),
    onSave: async (reason) => {
      if (!/^[a-z][a-z0-9_]{1,59}$/.test(form.key) || !form.register.trim() || !form.title_en.trim()) return false;
      await save.mutateAsync({ entry: form, reason });
      setForm(blank);
      return true;
    },
  });
  if (!q.data) return <QueryFallback queries={[q]} testid="report-catalogue-loading" />;
  const valid = /^[a-z][a-z0-9_]{1,59}$/.test(form.key) && form.register.trim() && form.title_en.trim();
  return (
    <section className="card space-y-4 p-4" data-testid="page-report-catalogue-settings">
      <div>
        <h2 className="font-bold">{t('reportCatalogueSet.title')}</h2>
        <p className="text-sm text-mute">{t('reportCatalogueSet.note')}</p>
        <p className="text-xs text-mute">{t('reportCatalogueSet.off_by_default')}</p>
      </div>
      <div className="space-y-2">
        {q.data.items.length === 0 && <p className="text-sm text-mute" data-testid="report-catalogue-empty">{t('reportCatalogueSet.empty')}</p>}
        {q.data.items.map((e) => (
          <div key={e.key} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-catalogue-${e.key}`}>
            <span className="font-semibold">{e.title_en}</span><span className="text-mute">{e.key} · {e.register} · {e.group}</span>
            <span className="chip">{e.enabled ? t('reportCatalogueSet.enabled') : t('reportCatalogueSet.disabled')}</span>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setForm(e)}>{t('reportCatalogueSet.edit')}</button>
          </div>
        ))}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.key')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.register')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-register" value={form.register} onChange={(e) => setForm({ ...form, register: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.group')}
          <Select className="input mt-1 w-full font-normal" data-testid="report-catalogue-group" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })}>
            {GROUPS.map((g) => <option key={g} value={g}>{t(`reportCatalogueSet.group_${g}`)}</option>)}
          </Select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.title_en')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-title-en" value={form.title_en} onChange={(e) => setForm({ ...form, title_en: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.title_ar')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-title-ar" value={form.title_ar} onChange={(e) => setForm({ ...form, title_ar: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.group_by')}
          <Select className="input mt-1 w-full font-normal" data-testid="report-catalogue-group-by" value={form.group_by} onChange={(e) => setForm({ ...form, group_by: e.target.value })}>
            {['state', 'region', 'record_type', 'site_code'].map((g) => <option key={g} value={g}>{g}</option>)}
          </Select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.default_view')}
          <Select className="input mt-1 w-full font-normal" data-testid="report-catalogue-view" value={form.default_view} onChange={(e) => setForm({ ...form, default_view: e.target.value })}>
            {['table', 'grouped', 'chart', 'cards'].map((g) => <option key={g} value={g}>{t(`reportCatalogueSet.view_${g}`)}</option>)}
          </Select></label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" data-testid="report-catalogue-enabled" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          {t('reportCatalogueSet.enabled')}</label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="report-catalogue-save" disabled={!valid} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <div className="space-y-2">
        <h3 className="font-semibold">{t('reportCatalogueSet.designs')}</h3>
        <p className="text-sm text-mute">{t('reportCatalogueSet.designs_note')}</p>
        {(designs.data?.items ?? []).map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-design-${d.id}`}>
            <span className="font-semibold">{d.name}</span><span className="text-mute">{d.report_key}</span>
            <span className="chip">{d.shared ? t('reportCatalogueSet.shared') : t('reportCatalogueSet.private')}</span>
            {d.mine && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`report-design-share-${d.id}`} onClick={() => share.mutate(d)}>
              {d.shared ? t('reportCatalogueSet.make_private') : t('reportCatalogueSet.make_shared')}</button>}
          </div>
        ))}
      </div>
      <BoardPackSettingsSection />
      <ReportCustomSettingsSection />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="report-catalogue-dialog" title={t('reportCatalogueSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ entry: form, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setForm(blank); } })} />
      )}
    </section>
  );
}


type BoardPackForm = Omit<BoardPackSettings, 'version' | 'can_edit'>;
type CustomForm = Omit<ReportCustomSettings, 'version' | 'can_edit'>;

function Check({ testid, label, checked, disabled, onChange }: { testid: string; label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm font-semibold">
      <input type="checkbox" data-testid={testid} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
function Num({ testid, label, value, min, max, disabled, onChange }: { testid: string; label: string; value: number; min: number; max: number; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm font-semibold">{label}
      <input type="number" className="input mt-1 w-full font-normal" data-testid={testid} value={value} min={min} max={max} disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))} /></label>
  );
}


/** One settings section's unsaved guard + save dialog, shared by the board-pack
 *  and customized-reports sections: every save carries a reason and is audited. */
function useSectionGuard<F>(label: string, dirty: boolean,
  save: { mutateAsync: (v: { version: number; reason: string; settings: F }) => Promise<unknown> },
  cur: { version: number; can_edit: boolean } | undefined, value: F | null, setForm: (f: F | null) => void) {
  useUnsavedGuard({
    scope: 'settings', needsReason: true, label, dirty,
    onSave: async (reason) => {
      if (!cur || !value || !cur.can_edit) return false;
      await save.mutateAsync({ version: cur.version, reason, settings: value });
      setForm(null);
      return true;
    },
  });
}
function SectionSave<F>({ prefix, title, dirty, valid, cur, value, open, setOpen, setForm, save }: {
  prefix: string; title: string; dirty: boolean; valid: boolean;
  cur: { version: number; can_edit: boolean }; value: F; open: boolean;
  setOpen: (o: boolean) => void; setForm: (f: F | null) => void;
  save: { isPending: boolean; isError: boolean; error: ApiError | null;
    mutate: (v: { version: number; reason: string; settings: F }, o: { onSuccess: () => void }) => void };
}) {
  const { t } = useTranslation();
  const toast = useToast();
  return (<>
    <button type="button" className="btn btn-accent" data-testid={`${prefix}-save`} disabled={!dirty || !valid || !cur.can_edit} onClick={() => setOpen(true)}>{t('common.save')}</button>
    {open && (
      <FormDialog open onClose={() => setOpen(false)} testid={`${prefix}-dialog`} title={title} busy={save.isPending}
        error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => save.mutate({ version: cur.version, reason, settings: value }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setForm(null); } })} />
    )}
  </>);
}

/** Board pack (11619): off by default; section cap and the two required-section switches. */
function BoardPackSettingsSection() {
  const { t } = useTranslation();
  const q = useBoardPackSettings();
  const save = useSaveBoardPackSettings();
  const [form, setForm] = useState<BoardPackForm | null>(null);
  const [open, setOpen] = useState(false);
  const cur = q.data;
  const value: BoardPackForm | null = form ?? (cur ? { enabled: cur.enabled, max_sections: cur.max_sections, require_decisions_section: cur.require_decisions_section, require_exceptions_section: cur.require_exceptions_section } : null);
  const dirty = !!cur && !!value && JSON.stringify(value) !== JSON.stringify({ enabled: cur.enabled, max_sections: cur.max_sections, require_decisions_section: cur.require_decisions_section, require_exceptions_section: cur.require_exceptions_section });
  useSectionGuard(t('reportCatalogueSet.board_title'), dirty, save, cur, value, setForm);
  if (!cur || !value) return <QueryFallback queries={[q]} testid="report-board-pack-loading" />;
  const valid = Number.isInteger(value.max_sections) && value.max_sections >= 1 && value.max_sections <= 50;
  const set = (patch: Partial<BoardPackForm>) => setForm({ ...value, ...patch });
  return (
    <div className="space-y-3 border-t border-line pt-4" data-testid="report-board-pack-settings">
      <div>
        <h3 className="font-semibold">{t('reportCatalogueSet.board_title')}</h3>
        <p className="text-sm text-mute">{t('reportCatalogueSet.board_note')}</p>
        <p className="text-xs text-mute">{t('reportCatalogueSet.version')}: <span data-testid="report-board-pack-version">{cur.version}</span>{!cur.can_edit && <> · {t('reportCatalogueSet.read_only')}</>}</p>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <Check testid="report-board-pack-enabled" label={t('reportCatalogueSet.board_enabled')} checked={value.enabled} disabled={!cur.can_edit} onChange={(v) => set({ enabled: v })} />
        <Num testid="report-board-pack-max-sections" label={t('reportCatalogueSet.board_max_sections')} value={value.max_sections} min={1} max={50} disabled={!cur.can_edit} onChange={(v) => set({ max_sections: v })} />
        <Check testid="report-board-pack-require-decisions" label={t('reportCatalogueSet.board_require_decisions')} checked={value.require_decisions_section} disabled={!cur.can_edit} onChange={(v) => set({ require_decisions_section: v })} />
        <Check testid="report-board-pack-require-exceptions" label={t('reportCatalogueSet.board_require_exceptions')} checked={value.require_exceptions_section} disabled={!cur.can_edit} onChange={(v) => set({ require_exceptions_section: v })} />
      </div>
      <SectionSave prefix="report-board-pack" title={t('reportCatalogueSet.board_title')} dirty={dirty} valid={valid} cur={cur} value={value} open={open} setOpen={setOpen} setForm={setForm} save={save} />
    </div>
  );
}

const CUSTOM_BOOL = [
  'custom_enabled', 'ask_visible', 'ask_contextual', 'require_maker_checker', 'data_change_enabled',
  'share_enabled', 'schedule_enabled', 'export_appendix', 'qc_block_publish', 'drill_enabled',
] as const;
const CUSTOM_NUM: [keyof CustomForm, number, number][] = [
  ['max_versions', 1, 500], ['max_definitions_per_owner', 1, 1000], ['max_rows', 10, 5000],
  ['bulk_threshold', 1, 10000], ['snapshot_retention_days', 1, 3650],
  ['mobile_mini_rows', 1, 100], ['mobile_mini_columns', 1, 12],
  ['data_change_expiry_hours', 1, 8760],
];

/** Customized Reports + Ask presence (11720): every switch, limit, Ask placement/size/shortcut,
 *  excluded surfaces and sensitive fields. Citation stays always required, shown locked. */
function ReportCustomSettingsSection() {
  const { t } = useTranslation();
  const q = useReportCustomSettings();
  const save = useSaveReportCustomSettings();
  const [form, setForm] = useState<CustomForm | null>(null);
  const [open, setOpen] = useState(false);
  const cur = q.data;
  const base: CustomForm | null = cur ? (({ version: _v, can_edit: _c, ...rest }) => rest)(cur) : null;
  const value = form ?? base;
  const dirty = !!base && !!value && JSON.stringify(value) !== JSON.stringify(base);
  useSectionGuard(t('reportCatalogueSet.custom_title'), dirty, save, cur, value, setForm);
  if (!cur || !value) return <QueryFallback queries={[q]} testid="report-custom-loading" />;
  const valid = CUSTOM_NUM.every(([k, lo, hi]) => Number.isInteger(value[k] as number) && (value[k] as number) >= lo && (value[k] as number) <= hi)
    && value.ask_shortcut.trim().length >= 1 && value.ask_shortcut.trim().length <= 20
    && value.ask_excluded_surfaces.length <= 50 && value.sensitive_fields.length <= 100;
  const set = (patch: Partial<CustomForm>) => setForm({ ...value, ...patch });
  const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
  return (
    <div className="space-y-3 border-t border-line pt-4" data-testid="report-custom-settings">
      <div>
        <h3 className="font-semibold">{t('reportCatalogueSet.custom_title')}</h3>
        <p className="text-sm text-mute">{t('reportCatalogueSet.custom_note')}</p>
        <p className="text-xs text-mute">{t('reportCatalogueSet.version')}: <span data-testid="report-custom-version">{cur.version}</span>{!cur.can_edit && <> · {t('reportCatalogueSet.read_only')}</>}</p>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {CUSTOM_BOOL.map((k) => (
          <Check key={k} testid={`report-custom-${k}`} label={t(`reportCatalogueSet.custom_${k}`)} checked={value[k]} disabled={!cur.can_edit} onChange={(v) => set({ [k]: v })} />
        ))}
        <Check testid="report-custom-citation_required" label={t('reportCatalogueSet.custom_citation_required')} checked disabled onChange={() => undefined} />
      </div>
      <h4 className="font-semibold">{t('reportCatalogueSet.ask_title')}</h4>
      <p className="text-sm text-mute">{t('reportCatalogueSet.ask_note')}</p>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.ask_position')}
          <Select className="input mt-1 w-full font-normal" data-testid="report-custom-ask_position" value={value.ask_position} disabled={!cur.can_edit}
            onChange={(e) => set({ ask_position: e.target.value as CustomForm['ask_position'] })}>
            {(['auto', 'header', 'navigation'] as const).map((o) => <option key={o} value={o}>{t(`reportCatalogueSet.ask_position_${o}`)}</option>)}
          </Select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.ask_size')}
          <Select className="input mt-1 w-full font-normal" data-testid="report-custom-ask_size" value={value.ask_size} disabled={!cur.can_edit}
            onChange={(e) => set({ ask_size: e.target.value as CustomForm['ask_size'] })}>
            {(['compact', 'standard', 'large'] as const).map((o) => <option key={o} value={o}>{t(`reportCatalogueSet.ask_size_${o}`)}</option>)}
          </Select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.ask_mobile_position')}
          <Select className="input mt-1 w-full font-normal" data-testid="report-custom-ask_mobile_position" value={value.ask_mobile_position} disabled={!cur.can_edit}
            onChange={(e) => set({ ask_mobile_position: e.target.value as CustomForm['ask_mobile_position'] })}>
            {(['bottom', 'navigation', 'hidden'] as const).map((o) => <option key={o} value={o}>{t(`reportCatalogueSet.ask_mobile_${o}`)}</option>)}
          </Select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.ask_shortcut')}
          <input className="input mt-1 w-full font-normal" data-testid="report-custom-ask_shortcut" value={value.ask_shortcut} maxLength={20} disabled={!cur.can_edit}
            onChange={(e) => set({ ask_shortcut: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.ask_excluded_surfaces')}
          <input className="input mt-1 w-full font-normal" data-testid="report-custom-ask_excluded_surfaces" value={value.ask_excluded_surfaces.join(', ')} disabled={!cur.can_edit}
            onChange={(e) => set({ ask_excluded_surfaces: list(e.target.value) })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.custom_sensitive_fields')}
          <input className="input mt-1 w-full font-normal" data-testid="report-custom-sensitive_fields" value={value.sensitive_fields.join(', ')} disabled={!cur.can_edit}
            onChange={(e) => set({ sensitive_fields: list(e.target.value) })} /></label>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {CUSTOM_NUM.map(([k, lo, hi]) => (
          <Num key={k} testid={`report-custom-${k}`} label={t(`reportCatalogueSet.custom_${k}`)} value={value[k] as number} min={lo} max={hi} disabled={!cur.can_edit}
            onChange={(v) => set({ [k]: v })} />
        ))}
      </div>
      <SectionSave prefix="report-custom" title={t('reportCatalogueSet.custom_title')} dirty={dirty} valid={valid} cur={cur} value={value} open={open} setOpen={setOpen} setForm={setForm} save={save} />
    </div>
  );
}
