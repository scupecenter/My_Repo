import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  useDeleteSettingValue,
  useRollbackSettingValue,
  useSaveSettingValue,
  useSettingsRegistry,
  useSettingsEngineConstants,
  useSettingsEngineCoverage,
  useSettingsEngineKeys,
  useSettingsEngineMatrix,
  useSettingsEngineSearch,
  useSettingsEngineWhereUsed,
  useSettingsRegistryCompleteness,
  type SettingsRegistryItem,
} from '@/api/settingsRegistry';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

const SCOPES = ['system', 'global', 'project', 'user', 'device'] as const;

function fmt(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

/** Parse the editor text back to a value of the declared kind; null when it does not parse. */
function parseValue(item: SettingsRegistryItem, text: string): { ok: boolean; value?: unknown } {
  try {
    if (item.kind === 'bool') return { ok: text === 'true' || text === 'false', value: text === 'true' };
    if (item.kind === 'int') {
      const n = Number(text);
      return Number.isInteger(n) ? { ok: true, value: n } : { ok: false };
    }
    if (item.kind === 'text') return { ok: true, value: text };
    const v = JSON.parse(text) as unknown;
    if (item.kind === 'object' && (typeof v !== 'object' || v === null || Array.isArray(v))) return { ok: false };
    if ((item.kind === 'array' || item.kind === 'int_list') && !Array.isArray(v)) return { ok: false };
    return { ok: true, value: v };
  } catch {
    return { ok: false };
  }
}

function validate(item: SettingsRegistryItem, value: unknown): boolean {
  const rule = item.validation ?? {};
  if (rule.enum && !rule.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) return false;
  if (typeof value === 'number') {
    if (rule.min !== undefined && value < rule.min) return false;
    if (rule.max !== undefined && value > rule.max) return false;
  }
  if (typeof value === 'string') {
    if (rule.max_length !== undefined && value.length > rule.max_length) return false;
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) return false;
  }
  if (rule.required_keys && typeof value === 'object' && value !== null)
    if (!rule.required_keys.every((k) => k in (value as Record<string, unknown>))) return false;
  return true;
}

interface EditState {
  item: SettingsRegistryItem;
  scope: string;
  project: string;
  user: string;
  device: string;
  text: string;
  confirmed: boolean;
}

function initialText(item: SettingsRegistryItem, scope: string): string {
  if (item.sensitive) return '';
  const layer = (item.layers ?? []).find((l) => l.scope === scope);
  const v = scope === 'global' ? item.current_value : layer?.value ?? item.default;
  if (item.kind === 'text') return typeof v === 'string' ? v : '';
  return JSON.stringify(v ?? null, null, item.kind === 'object' || item.kind === 'array' ? 2 : 0);
}

/**
 * Settings > Data > Registry (9642): the dedicated screen over the generated registry doors. Every key
 * declared once in settings_registry is listed and searchable (key, group, description, Arabic/English
 * labels, consumers) with its scopes, default, current value, scoped layers and where-used consumers.
 * Editing a layer goes through the one write door (admin_save_setting) with a reason and If-Match; the
 * declared validation, confirmation and step-up policy are honoured, and sensitive values stay masked —
 * the admin types a new value, the stored one is never shown. Clearing a layer uses admin_delete_setting.
 */
export function SettingsRegistryScreen() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const q = useSettingsRegistry();
  const completeness = useSettingsRegistryCompleteness();
  const coverage = useSettingsEngineCoverage();
  const save = useSaveSettingValue();
  const del = useDeleteSettingValue();
  const rollback = useRollbackSettingValue();
  const whereUsed = useSettingsEngineWhereUsed();
  const constants = useSettingsEngineConstants();
  const matrix = useSettingsEngineMatrix();
  const engineKeys = useSettingsEngineKeys();
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('key') ?? '');
  const [scope, setScope] = useState('');
  const engineSearch = useSettingsEngineSearch(search);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data?.items ?? []).filter((i) => {
      if (scope && !(i.scopes ?? []).includes(scope)) return false;
      if (!needle) return true;
      const hay = [i.key, i.group, i.description ?? '', i.editor?.label_en ?? '', i.editor?.label_ar ?? '',
        i.owner_door ?? '', i.screen ?? '', ...(i.consumers ?? []).flatMap((c) => [c.surface, c.en ?? '', c.ar ?? ''])]
        .join(' ').toLowerCase();
      return hay.includes(needle);
    });
  }, [q.data, search, scope]);

  if (q.isError && (q.error as { status?: number }).status === 403)
    return <section className="card p-4" data-testid="settings-registry-readonly"><p className="text-sm text-mute">{t('settingsRegistry.readonly')}</p></section>;
  if (q.isError)
    return <p role="alert" className="card p-4 text-lateInk" data-testid="settings-registry-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="settings-registry-loading" />;

  const openEdit = (item: SettingsRegistryItem) => {
    const first = (item.scopes ?? []).includes('global') ? 'global' : item.scopes[0] ?? 'global';
    setDeleting(false);
    setEdit({ item, scope: first, project: '', user: '', device: '', text: initialText(item, first), confirmed: false });
  };

  const parsed = edit ? parseValue(edit.item, edit.text) : { ok: false };
  const valueOk = !!edit && parsed.ok && validate(edit.item, parsed.value);
  const ownerOk = !!edit && (edit.scope === 'project' ? edit.project.trim().length >= 2
    : edit.scope === 'user' ? /^[0-9a-f-]{36}$/i.test(edit.user.trim())
    : edit.scope === 'device' ? edit.device.trim() !== '' : true);
  const confirmOk = !!edit && (!edit.item.audit_policy?.confirm || edit.confirmed);
  const layer = edit ? (edit.item.layers ?? []).find((l) => l.scope === edit.scope
    && (edit.scope !== 'project' || l.project === edit.project.trim())
    && (edit.scope !== 'user' || l.user === edit.user.trim())
    && (edit.scope !== 'device' || l.device === edit.device.trim())) : undefined;
  const canDelete = !!edit && (edit.scope === 'global' ? edit.item.is_set : !!layer);

  const body = (reason: string) => ({
    key: edit!.item.key,
    scope: edit!.scope,
    ...(edit!.scope === 'project' ? { project: edit!.project.trim() } : {}),
    ...(edit!.scope === 'user' ? { user: edit!.user.trim() } : {}),
    ...(edit!.scope === 'device' ? { device: edit!.device.trim() } : {}),
    reason,
  });

  return (
    <section className="space-y-3" data-testid="settings-registry">
      <div className="card space-y-3 p-4">
        <div>
          <h2 className="font-bold">{t('settingsRegistry.title')}</h2>
          <p className="text-sm text-mute">{t('settingsRegistry.note', { total: q.data.total })}</p>
        </div>
        {coverage.data && (
          <p className="text-sm" data-testid="settings-engine-coverage">
            {t('settingsRegistry.coverage', {
              labelled: coverage.data.labelled_keys,
              total: coverage.data.total_keys,
              screened: coverage.data.screened_keys,
              guarded: coverage.data.guarded_keys,
              triggers: coverage.data.central_guard_triggers,
            })}
          </p>
        )}
        {completeness.data && (
          <p className="text-sm" data-testid="settings-registry-completeness">
            {completeness.data.complete
              ? t('settingsRegistry.complete')
              : t('settingsRegistry.incomplete', {
                  missing: completeness.data.in_settings_missing.length + completeness.data.in_system_values_missing.length
                    + completeness.data.in_scoped_missing.length,
                  owner: completeness.data.rows_missing_owner.length,
                  screen: completeness.data.rows_missing_screen.length,
                  noScreen: completeness.data.no_screen.length,
                })}
          </p>
        )}
        {(whereUsed.data || constants.data || matrix.data || engineKeys.data) && (
          <div className="space-y-1 text-sm" data-testid="settings-engine-doors">
            {engineKeys.data && (
              <p data-testid="settings-engine-keys">{t('settingsRegistry.engine_keys', {
                total: engineKeys.data.items.length,
                guarded: engineKeys.data.items.filter((i) => i.guarded).length,
              })}</p>
            )}
            {matrix.data && (
              <p data-testid="settings-engine-matrix">{t('settingsRegistry.engine_matrix', {
                total: matrix.data.summary.total,
                domains: matrix.data.summary.domains,
                missingOwner: matrix.data.summary.missing_owner.length,
              })}</p>
            )}
            {whereUsed.data && (
              <p data-testid="settings-engine-where-used">{t('settingsRegistry.engine_where_used', {
                total: whereUsed.data.total,
                used: whereUsed.data.items.filter((i) => (i.consumers ?? []).length > 0).length,
              })}</p>
            )}
            {constants.data && (
              <p data-testid="settings-engine-constants">{t('settingsRegistry.engine_constants', {
                total: constants.data.items.length,
                override: constants.data.items.filter((i) => i.override).length,
              })}</p>
            )}
            {search.trim() !== '' && engineSearch.data && (
              <p data-testid="settings-engine-search">{t('settingsRegistry.engine_search', {
                n: engineSearch.data.items.length,
              })}</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm font-semibold">{t('settingsRegistry.search')}
            <input type="search" className="input mt-1 font-normal" data-testid="settings-registry-search" value={search}
              placeholder={t('settingsRegistry.search_hint')} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label className="block text-sm font-semibold">{t('settingsRegistry.scope')}
            <Select className="input mt-1 w-auto font-normal" data-testid="settings-registry-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="">{t('settingsRegistry.scope_all')}</option>
              {SCOPES.map((s) => <option key={s} value={s}>{t(`settingsRegistry.scope_${s}`)}</option>)}
            </Select>
          </label>
        </div>
        <p className="text-xs text-mute" data-testid="settings-registry-count">{t('settingsRegistry.showing', { n: rows.length, total: q.data.total })}</p>
      </div>

      {rows.map((i) => (
        <article key={i.key} className="card space-y-2 p-4" data-testid={`settings-registry-row-${i.key}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold">{(ar ? i.editor?.label_ar : i.editor?.label_en) || i.key}</h3>
              <p className="font-mono text-xs text-mute" dir="ltr">{i.key}</p>
            </div>
            <button type="button" className="btn" data-testid={`settings-registry-edit-${i.key}`} onClick={() => openEdit(i)}>{t('settingsRegistry.edit')}</button>
          </div>
          {i.description && <p className="text-sm text-mute">{i.description}</p>}
          <dl className="grid gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div><dt className="text-xs text-mute">{t('settingsRegistry.group_kind')}</dt><dd>{i.group} · {i.kind}</dd></div>
            <div><dt className="text-xs text-mute">{t('settingsRegistry.scopes')}</dt><dd>{(i.scopes ?? []).map((s) => t(`settingsRegistry.scope_${s}`)).join('، ')}</dd></div>
            <div><dt className="text-xs text-mute">{t('settingsRegistry.default')}</dt><dd className="break-all font-mono text-xs" dir="ltr">{i.sensitive ? t('settingsRegistry.masked') : fmt(i.default)}</dd></div>
            <div><dt className="text-xs text-mute">{t('settingsRegistry.current')}</dt><dd className="break-all font-mono text-xs" dir="ltr">{i.sensitive ? t('settingsRegistry.masked') : fmt(i.current_value)}{i.is_set ? '' : ` (${t('settingsRegistry.not_set')})`}</dd></div>
            <div><dt className="text-xs text-mute">{t('settingsRegistry.screen')}</dt><dd className="break-all font-mono text-xs" dir="ltr">{i.screen ?? t('settingsRegistry.unverified')}</dd></div>
            <div><dt className="text-xs text-mute">{t('settingsRegistry.owner_door')}</dt><dd className="break-all font-mono text-xs" dir="ltr">{i.owner_door ?? t('settingsRegistry.unverified')}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-mute">{t('settingsRegistry.where_used')}</dt>
              <dd>{(i.consumers ?? []).length ? (i.consumers ?? []).map((c) => `${c.surface}: ${(ar ? c.ar : c.en) || c.route || ''}`).join(' · ') : '—'}</dd></div>
          </dl>
          {(i.layers ?? []).length > 0 && (
            <ul className="text-xs text-mute" data-testid={`settings-registry-layers-${i.key}`}>
              {(i.layers ?? []).map((l, n) => (
                <li key={n}>{t(`settingsRegistry.scope_${l.scope}`)}{l.project ? ` ${l.project}` : ''}{l.device ? ` ${l.device}` : ''}: <span className="font-mono" dir="ltr">{i.sensitive ? t('settingsRegistry.masked') : fmt(l.value)}</span></li>
              ))}
            </ul>
          )}
          {(i.audit_policy?.step_up || i.audit_policy?.confirm || i.sensitive) && (
            <p className="text-xs text-mute">
              {[i.audit_policy?.step_up ? t('settingsRegistry.policy_step_up') : '',
                i.audit_policy?.confirm ? t('settingsRegistry.policy_confirm') : '',
                i.sensitive ? t('settingsRegistry.policy_sensitive') : ''].filter(Boolean).join(' · ')}
            </p>
          )}
        </article>
      ))}
      {rows.length === 0 && <p className="card p-4 text-sm text-mute" data-testid="settings-registry-empty">{t('settingsRegistry.empty')}</p>}

      {edit && !deleting && !rollingBack && (
        <FormDialog open onClose={() => setEdit(null)} testid="settings-registry-dialog" wide
          title={`${t('settingsRegistry.edit')}: ${edit.item.key}`} busy={save.isPending}
          disabled={!valueOk || !ownerOk || !confirmOk}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(
            { ...body(reason), value: parsed.value, version: edit.scope === 'global' ? edit.item.value_version : layer?.version ?? 0 },
            { onSuccess: () => { toast(t('settings.audited')); setEdit(null); } },
          )}>
          <div className="space-y-3">
            <label className="block text-sm font-semibold">{t('settingsRegistry.scope')}
              <Select className="input mt-1 w-auto font-normal" data-testid="settings-registry-dialog-scope" value={edit.scope}
                onChange={(e) => setEdit({ ...edit, scope: e.target.value, text: initialText(edit.item, e.target.value) })}>
                {edit.item.scopes.map((s) => <option key={s} value={s}>{t(`settingsRegistry.scope_${s}`)}</option>)}
              </Select>
            </label>
            {edit.scope === 'project' && (
              <label className="block text-sm font-semibold">{t('settingsRegistry.project')}
                <input className="input mt-1 font-normal" data-testid="settings-registry-dialog-project" value={edit.project}
                  onChange={(e) => setEdit({ ...edit, project: e.target.value })} />
              </label>
            )}
            {edit.scope === 'user' && (
              <label className="block text-sm font-semibold">{t('settingsRegistry.user')}
                <input className="input mt-1 font-normal" data-testid="settings-registry-dialog-user" value={edit.user} dir="ltr"
                  onChange={(e) => setEdit({ ...edit, user: e.target.value })} />
              </label>
            )}
            {edit.scope === 'device' && (
              <label className="block text-sm font-semibold">{t('settingsRegistry.device')}
                <input className="input mt-1 font-normal" data-testid="settings-registry-dialog-device" value={edit.device}
                  onChange={(e) => setEdit({ ...edit, device: e.target.value })} />
              </label>
            )}
            <label className="block text-sm font-semibold">{t('settingsRegistry.value')}
              {edit.item.validation.enum ? (
                <Select className="input mt-1 w-auto font-normal" data-testid="settings-registry-dialog-value" value={edit.text}
                  onChange={(e) => setEdit({ ...edit, text: e.target.value })}>
                  {edit.item.validation.enum.map((v) => <option key={String(v)} value={String(v)}>{String(v)}</option>)}
                </Select>
              ) : edit.item.kind === 'bool' ? (
                <Select className="input mt-1 w-auto font-normal" data-testid="settings-registry-dialog-value" value={edit.text}
                  onChange={(e) => setEdit({ ...edit, text: e.target.value })}>
                  <option value="false">{t('settingsRegistry.off')}</option>
                  <option value="true">{t('settingsRegistry.on')}</option>
                </Select>
              ) : edit.item.kind === 'int' || edit.item.kind === 'text' ? (
                <input className="input mt-1 font-normal" data-testid="settings-registry-dialog-value" value={edit.text}
                  type={edit.item.kind === 'int' ? 'number' : 'text'}
                  min={edit.item.validation.min} max={edit.item.validation.max} maxLength={edit.item.validation.max_length}
                  onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
              ) : (
                <textarea className="input mt-1 min-h-32 font-mono text-xs font-normal" data-testid="settings-registry-dialog-value" value={edit.text} dir="ltr"
                  onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
              )}
              <span className="block text-xs font-normal text-mute">
                {t('settingsRegistry.default')}: <span className="font-mono" dir="ltr">{edit.item.sensitive ? t('settingsRegistry.masked') : fmt(edit.item.default)}</span>
                {edit.item.sensitive ? ` · ${t('settingsRegistry.sensitive_hint')}` : ''}
              </span>
            </label>
            {!valueOk && <p role="alert" className="text-sm text-lateInk" data-testid="settings-registry-dialog-invalid">{t('settingsRegistry.invalid')}</p>}
            {edit.item.audit_policy.step_up && <p className="text-sm text-mute">{t('registryCards.step_up_note')}</p>}
            {edit.item.audit_policy?.confirm && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" data-testid="settings-registry-dialog-confirm" checked={edit.confirmed}
                  onChange={(e) => setEdit({ ...edit, confirmed: e.target.checked })} />
                <span>{t('settingsRegistry.confirm_change')}</span>
              </label>
            )}
            {canDelete && (
              <span className="flex flex-wrap gap-2">
                <button type="button" className="btn" data-testid="settings-registry-dialog-delete" onClick={() => setDeleting(true)}>
                  {t('settingsRegistry.clear_layer')}
                </button>
                <button type="button" className="btn" data-testid="settings-registry-dialog-rollback" onClick={() => setRollingBack(true)}>
                  {t('settingsRegistry.rollback_layer')}
                </button>
              </span>
            )}
          </div>
        </FormDialog>
      )}

      {edit && deleting && (
        <FormDialog open onClose={() => setDeleting(false)} testid="settings-registry-delete-dialog" danger
          title={`${t('settingsRegistry.clear_layer')}: ${edit.item.key}`} busy={del.isPending}
          error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setDeleting(false); setEdit(null); } })}>
          <p className="text-sm text-mute">{t('settingsRegistry.clear_note')}</p>
          {edit.item.audit_policy.step_up && <p className="text-sm text-mute">{t('registryCards.step_up_note')}</p>}
        </FormDialog>
      )}

      {edit && rollingBack && (
        <FormDialog open onClose={() => setRollingBack(false)} testid="settings-registry-rollback-dialog" danger
          title={`${t('settingsRegistry.rollback_layer')}: ${edit.item.key}`} busy={rollback.isPending}
          error={rollback.isError ? errText(rollback.error, t) : null}
          onSubmit={(reason) => rollback.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setRollingBack(false); setEdit(null); } })}>
          <p className="text-sm text-mute">{t('settingsRegistry.rollback_note')}</p>
          {edit.item.audit_policy.step_up && <p className="text-sm text-mute">{t('registryCards.step_up_note')}</p>}
        </FormDialog>
      )}
    </section>
  );
}
