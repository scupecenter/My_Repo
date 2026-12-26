import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry, type SettingsRegistryItem } from '@/api/settingsRegistry';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Registers > Dimensions & custody (O&M 4/8, migration 999723): the dedicated screen for the
 * two om.* keys the shared-register dimensions and the one custody scope read. Both cards read the
 * declared registry row and write the global layer through the one write door (admin_save_setting)
 * with a reason and If-Match, exactly like RegistryKeyCards; no second settings door is opened.
 * Custody stays off until an admin enables it here; enforce off is shadow mode (nothing narrows).
 */

const CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCodes(text: string): string[] | null {
  const codes = text.split(/[\s,]+/).map((c) => c.trim().toLowerCase()).filter(Boolean);
  if (codes.some((c) => !CODE.test(c))) return null;
  return [...new Set(codes)];
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** user_units: { user uuid: [unit codes] } — anything else is refused before it can reach the door. */
export function validUserUnits(v: Record<string, unknown>): boolean {
  return Object.entries(v).every(([user, units]) =>
    UUID.test(user) && Array.isArray(units) && units.every((u) => typeof u === 'string' && CODE.test(u.toLowerCase())));
}

function useRegistryKey(key: string) {
  const q = useSettingsRegistry();
  return { q, item: q.data?.items.find((i) => i.key === key) };
}

function CardShell({ testid, title, note, q, item, children }: {
  testid: string;
  title: string;
  note: string;
  q: ReturnType<typeof useSettingsRegistry>;
  item: SettingsRegistryItem | undefined;
  children: (item: SettingsRegistryItem) => ReactNode;
}) {
  const { t } = useTranslation();
  if (q.isError && (q.error as { status?: number }).status === 403)
    return <section className="card p-4" data-testid={`${testid}-readonly`}><p className="text-sm text-mute">{t('registryCards.readonly')}</p></section>;
  if (q.isError)
    return <p role="alert" className="card p-4 text-lateInk" data-testid={`${testid}-error`}>{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid={`${testid}-loading`} />;
  if (!item)
    return <p role="alert" className="card p-4 text-lateInk" data-testid={`${testid}-missing`}>{t('registryCards.missing')}</p>;
  return (
    <section className="card space-y-3 p-4" data-testid={testid}>
      <div>
        <h2 className="font-bold">{title}</h2>
        <p className="text-sm text-mute">{note}</p>
      </div>
      {children(item)}
    </section>
  );
}

interface DimensionsValue {
  owning_units: string[];
  work_types: string[];
  cost_classes: string[];
  register_defaults: Record<string, unknown>;
}

function dimensionsOf(item: SettingsRegistryItem): DimensionsValue {
  const v = (item.current_value ?? item.default ?? {}) as Partial<DimensionsValue>;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((c): c is string => typeof c === 'string') : []);
  return {
    owning_units: list(v.owning_units),
    work_types: list(v.work_types),
    cost_classes: list(v.cost_classes),
    register_defaults: parseJsonObject(JSON.stringify(v.register_defaults ?? {})) ?? {},
  };
}

function DimensionsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('om.register_dimensions');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<{ owning: string; work: string; cost: string; defaults: string } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="om-dimensions" title={t('omDimensions.title')} note={t('omDimensions.note')} q={q} item={item}>
      {(it) => {
        const cur = dimensionsOf(it);
        const d = draft ?? {
          owning: cur.owning_units.join(', '),
          work: cur.work_types.join(', '),
          cost: cur.cost_classes.join(', '),
          defaults: JSON.stringify(cur.register_defaults, null, 2),
        };
        const owning = parseCodes(d.owning);
        const work = parseCodes(d.work);
        const cost = parseCodes(d.cost);
        const defaults = parseJsonObject(d.defaults);
        const valid = owning !== null && work !== null && cost !== null && defaults !== null;
        const value: DimensionsValue | null = valid
          ? { owning_units: owning, work_types: work, cost_classes: cost, register_defaults: defaults }
          : null;
        const dirty = value !== null && JSON.stringify(value) !== JSON.stringify(cur);
        const edit = (patch: Partial<typeof d>) => setDraft({ ...d, ...patch });
        const submit = (reason: string, done: (ok: boolean) => void) => {
          if (!value) return;
          save.mutate(
            { key: it.key, scope: 'global', value, reason, version: it.value_version },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done(true); }, onError: () => done(false) },
          );
        };
        const field = (label: string, hint: string, testid: string, text: string, key: keyof typeof d) => (
          <label className="block text-sm font-semibold">{label}
            <input className="input mt-1 w-full font-mono font-normal" dir="ltr" data-testid={testid} value={text}
              onChange={(e) => edit({ [key]: e.target.value })} />
            <span className="block text-xs font-normal text-mute">{hint}</span>
          </label>
        );
        return (
          <>
            {field(t('omDimensions.owning_units'), t('omDimensions.owning_units_hint'), 'om-dimensions-owning-units', d.owning, 'owning')}
            {field(t('omDimensions.work_types'), t('omDimensions.work_types_hint'), 'om-dimensions-work-types', d.work, 'work')}
            {field(t('omDimensions.cost_classes'), t('omDimensions.cost_classes_hint'), 'om-dimensions-cost-classes', d.cost, 'cost')}
            <label className="block text-sm font-semibold">{t('omDimensions.register_defaults')}
              <textarea className="input mt-1 w-full font-mono font-normal" dir="ltr" rows={4} data-testid="om-dimensions-defaults"
                value={d.defaults} onChange={(e) => edit({ defaults: e.target.value })} />
              <span className="block text-xs font-normal text-mute">{t('omDimensions.register_defaults_hint')}</span>
            </label>
            {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="om-dimensions-invalid">{t('omDimensions.invalid')}</p>}
            <button type="button" className="btn btn-accent" data-testid="om-dimensions-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
              onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
            {open && (
              <FormDialog open onClose={() => setOpen(false)} testid="om-dimensions-dialog" title={t('omDimensions.title')}
                busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
                onSubmit={(reason) => submit(reason, () => undefined)}>
                <p className="text-sm text-mute">{t('omDimensions.confirm')}</p>
              </FormDialog>
            )}
          </>
        );
      }}
    </CardShell>
  );
}

interface CustodyValue {
  enabled: boolean;
  enforce: boolean;
  user_units: Record<string, unknown>;
}

function custodyOf(item: SettingsRegistryItem): CustodyValue {
  const v = (item.current_value ?? item.default ?? {}) as Partial<CustodyValue>;
  return {
    enabled: v.enabled === true,
    enforce: v.enforce !== false,
    user_units: parseJsonObject(JSON.stringify(v.user_units ?? {})) ?? {},
  };
}

function CustodyCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { q, item } = useRegistryKey('om.custody_scope');
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<{ enabled: boolean; enforce: boolean; userUnits: string } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <CardShell testid="om-custody" title={t('omDimensions.custody_title')} note={t('omDimensions.custody_note')} q={q} item={item}>
      {(it) => {
        const cur = custodyOf(it);
        const d = draft ?? { enabled: cur.enabled, enforce: cur.enforce, userUnits: JSON.stringify(cur.user_units, null, 2) };
        const userUnits = parseJsonObject(d.userUnits);
        const valid = userUnits !== null && validUserUnits(userUnits);
        const value: CustodyValue | null = valid ? { enabled: d.enabled, enforce: d.enforce, user_units: userUnits } : null;
        const dirty = value !== null && JSON.stringify(value) !== JSON.stringify(cur);
        const submit = (reason: string, done: (ok: boolean) => void) => {
          if (!value) return;
          save.mutate(
            { key: it.key, scope: 'global', value, reason, version: it.value_version },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done(true); }, onError: () => done(false) },
          );
        };
        return (
          <>
            <SwitchRow label={t('omDimensions.custody_enabled')} checked={d.enabled} testid="om-custody-enabled"
              onChange={(on) => setDraft({ ...d, enabled: on })} />
            <SwitchRow label={t('omDimensions.custody_enforce')} checked={d.enforce} testid="om-custody-enforce"
              onChange={(on) => setDraft({ ...d, enforce: on })} />
            <p className="text-xs text-mute" data-testid="om-custody-mode">
              {t(!d.enabled ? 'omDimensions.custody_mode_off' : d.enforce ? 'omDimensions.custody_mode_enforced' : 'omDimensions.custody_mode_shadow')}
            </p>
            <label className="block text-sm font-semibold">{t('omDimensions.user_units')}
              <textarea className="input mt-1 w-full font-mono font-normal" dir="ltr" rows={4} data-testid="om-custody-user-units"
                value={d.userUnits} onChange={(e) => setDraft({ ...d, userUnits: e.target.value })} />
              <span className="block text-xs font-normal text-mute">{t('omDimensions.user_units_hint')}</span>
            </label>
            {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="om-custody-invalid">{t('omDimensions.user_units_invalid')}</p>}
            <button type="button" className="btn btn-accent" data-testid="om-custody-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
              onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
            {open && (
              <FormDialog open onClose={() => setOpen(false)} testid="om-custody-dialog" title={t('omDimensions.custody_title')}
                busy={save.isPending} danger={d.enabled && d.enforce}
                error={save.isError ? errText(save.error, t) : null}
                onSubmit={(reason) => submit(reason, () => undefined)}>
                <p className="text-sm text-mute">{t(d.enabled && d.enforce ? 'omDimensions.custody_confirm_enforced' : 'omDimensions.custody_confirm')}</p>
              </FormDialog>
            )}
          </>
        );
      }}
    </CardShell>
  );
}

export function OmRegisterDimensionsSettings() {
  return (
    <div className="space-y-3" data-testid="page-om-dimensions">
      <DimensionsCard />
      <CustodyCard />
    </div>
  );
}
