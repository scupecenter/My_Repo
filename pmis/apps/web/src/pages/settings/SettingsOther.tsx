import { ListChecks } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useGapPut, useGapSettings, type GapSettings } from '@/api/settingsGap';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';
import { isAdmin } from '@/lib/perm';

type Pending = { slug: string; body: Record<string, unknown>; version?: number; title: string } | null;

/**
 * Settings > Data > Other settings (settings editable-values audit, migration 4003). The eight non-security seeded settings this screen
 * owns, one card each. drafts.retention_days, calc.gate_lock_exempt_tasks, calc.milestone_ge_gate and dashboard.health_approved_factors
 * are edited by the System values screen (migrations 2785-2792), not duplicated here. Every save needs a reason and goes through the audited door of the card; the approval digest and the
 * field trip card also send If-Match. The security-classified keys of the audit stay code-only. System administrators only.
 * Each card is keyed by its saved value, so a successful save remounts it with the fresh value.
 */
export function SettingsOther() {
  const { t } = useTranslation();
  const q = useGapSettings();
  const me = useMe(true);
  const toast = useToast();
  const put = useGapPut();
  const [pending, setPending] = useState<Pending>(null);
  const canEdit = isAdmin(me.data) || !!me.data?.effective.grants.some((g) => (g.action as string) === 'edit' && (g.module_key as string) === 'admin.settings');
  if (!q.data) return <QueryFallback queries={[q]} testid="other-loading" />;
  const d = q.data;
  const save = (p: NonNullable<Pending>, reason: string) =>
    put.mutate({ slug: p.slug, body: { ...p.body, reason }, ...(p.version !== undefined ? { version: p.version } : {}) }, { onSuccess: () => { toast(t('settingsOther.done')); setPending(null); } });
  const card = (id: string, body: ReactNode) => (
    <div className="card space-y-3 p-4" data-testid={`other-card-${id}`}>
      <h3 className="font-semibold">{t(`settingsOther.${id}_title`)}</h3>
      <p className="text-sm text-mute">{t(`settingsOther.${id}_hint`)}</p>
      {body}
    </div>
  );
  const saveBtn = (id: string, p: Omit<NonNullable<Pending>, 'title'>, disabled = false) => (
    <div>{canEdit && <button type="button" className="btn" data-testid={`other-save-${id}`} disabled={disabled} onClick={() => { put.reset(); setPending({ ...p, title: t(`settingsOther.${id.split('-')[0]!}_title`) }); }}>{t('settingsOther.save')}</button>}</div>
  );
  return (
    <section className="space-y-4" data-testid="page-settings-other">
      <div className="card space-y-2 p-4">
        <h2 className="flex items-center gap-2 font-bold"><ListChecks size={16} aria-hidden />{t('settingsOther.title')}</h2>
        <p className="text-sm text-mute">{t('settingsOther.note')}</p>
      </div>
      <DigestCard key={`digest-${d.approval_digest.version}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <ListCard key={`roles-${d.manual_items_roles.join('|')}`} id="roles" value={d.manual_items_roles} slug="manual-items-roles" card={card} saveBtn={saveBtn} t={t} />
      <FormsCard key={`forms-${d.form_blank_rows.DN}-${d.form_blank_rows.RN}-${d.form_blank_rows.PAC}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <MasterStatusCard key={`ms-${JSON.stringify(d.master_order_status_derived)}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <TripCard key={`trip-${d.trip_settings.version}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <OmCard key={`om-${d.om_team_assigned}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <TzCard key={`tz-${d.calc_timezone}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <ExclCard key={`excl-${d.exclude_overrides}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <AuditMapCard key={`amap-${JSON.stringify(d.audit_entity_modules)}`} d={d} card={card} saveBtn={saveBtn} t={t} />
      <ListCard key={`afull-${d.audit_full_reader_roles.join('|')}`} id="afull" value={d.audit_full_reader_roles} slug="audit-full-reader-roles" card={card} saveBtn={saveBtn} t={t} />
      <ListCard key={`alead-${d.audit_team_lead_roles.join('|')}`} id="alead" value={d.audit_team_lead_roles} slug="audit-team-lead-roles" card={card} saveBtn={saveBtn} t={t} />
      <KnobCard key={`xlink-${d.export_link_days}`} id="xlink" slug="export-link-days" value={d.export_link_days} min={1} max={90} card={card} saveBtn={saveBtn} t={t} />
      <KnobCard key={`mcap-${d.address_send_per_hour}`} id="mcap" slug="address-send-cap" value={d.address_send_per_hour} min={1} max={1000} card={card} saveBtn={saveBtn} t={t} />
      {pending && (
        <FormDialog open onClose={() => setPending(null)} testid="other-dialog" busy={put.isPending} error={put.isError ? errText(put.error, t) : null}
          title={t('settingsOther.save_title', { name: pending.title })}
          onSubmit={(reason) => save(pending, reason)}>
          <p className="text-sm text-mute" dir="ltr">{pending.slug}</p>
        </FormDialog>
      )}
    </section>
  );
}

type T = (k: string) => string;
type CardFn = (id: string, body: ReactNode) => ReactNode;
type SaveFn = (id: string, p: Omit<NonNullable<Pending>, 'title'>, disabled?: boolean) => ReactNode;
type CardProps = { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T };

function DigestCard({ d, card, saveBtn, t }: CardProps) {
  const [enabled, setEnabled] = useState(d.approval_digest.enabled);
  const [days, setDays] = useState(String(d.approval_digest.stale_days));
  const n = Number(days);
  const ok = Number.isInteger(n) && n >= 1 && n <= 90;
  return card('digest', (
    <>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="other-digest-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{t('settingsOther.enabled')}</label>
      <label className="block text-sm">{t('settingsOther.stale_days')}<input className="input mt-1 w-28" data-testid="other-digest-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
      {saveBtn('digest', { slug: 'approval-digest', body: { enabled, stale_days: n }, version: d.approval_digest.version }, !ok)}
    </>
  ));
}

function ListCard({ id, value, slug, card, saveBtn, t }: { id: string; value: string[]; slug: string; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [text, setText] = useState(value.join('\n'));
  const items = text.split('\n').map((s) => s.trim()).filter(Boolean);
  return card(id, (
    <>
      <label className="block text-sm">{t('settingsOther.items')}<textarea className="input mt-1 w-full font-mono" dir="ltr" rows={4} data-testid={`other-${id}-items`} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {saveBtn(id, { slug, body: { items } })}
    </>
  ));
}

function FormsCard({ d, card, saveBtn }: CardProps) {
  const [vals, setVals] = useState(() => ({ DN: String(d.form_blank_rows.DN), RN: String(d.form_blank_rows.RN), PAC: String(d.form_blank_rows.PAC) }));
  return card('forms', (
    <div className="space-y-2">
      {(['DN', 'RN', 'PAC'] as const).map((f) => {
        const n = Number(vals[f]);
        const ok = Number.isInteger(n) && n >= 0 && n <= 20;
        return (
          <div key={f} className="flex items-end gap-2">
            <label className="block text-sm"><span className="font-mono" dir="ltr">{f}</span><input className="input mt-1 w-24" data-testid={`other-forms-${f}`} inputMode="numeric" value={vals[f]} onChange={(e) => setVals((v) => ({ ...v, [f]: e.target.value }))} /></label>
            {saveBtn(`forms-${f}`, { slug: 'form-blank-rows', body: { form: f, rows: n } }, !ok)}
          </div>
        );
      })}
    </div>
  ));
}

function MasterStatusCard({ d, card, saveBtn, t }: CardProps) {
  const [open, setOpen] = useState(d.master_order_status_derived.open);
  const [completed, setCompleted] = useState(d.master_order_status_derived.completed);
  const [cf, setCf] = useState(d.master_order_status_derived.completion_field ?? '');
  const ok = open.trim() !== '' && completed.trim() !== '';
  return card('master_status', (
    <>
      <label className="block text-sm">{t('settingsOther.open')}<input className="input mt-1 w-56" data-testid="other-ms-open" value={open} onChange={(e) => setOpen(e.target.value)} /></label>
      <label className="block text-sm">{t('settingsOther.completed')}<input className="input mt-1 w-56" data-testid="other-ms-completed" value={completed} onChange={(e) => setCompleted(e.target.value)} /></label>
      <label className="block text-sm">{t('settingsOther.completion_field')}<input className="input mt-1 w-56 font-mono" dir="ltr" data-testid="other-ms-cf" value={cf} onChange={(e) => setCf(e.target.value)} placeholder={t('settingsOther.completion_field_none')} /></label>
      {saveBtn('master_status', { slug: 'master-order-status', body: { open: open.trim(), completed: completed.trim(), completion_field: cf.trim() === '' ? null : cf.trim() } }, !ok)}
    </>
  ));
}

function TripCard({ d, card, saveBtn, t }: CardProps) {
  const [days, setDays] = useState(String(d.trip_settings.red_after_days));
  const [en, setEn] = useState(d.trip_settings.escalate_en);
  const [ar, setAr] = useState(d.trip_settings.escalate_ar);
  const n = Number(days);
  const ok = Number.isInteger(n) && n >= 0 && n <= 365 && en.trim() !== '' && ar.trim() !== '';
  return card('trip', (
    <>
      <label className="block text-sm">{t('settingsOther.red_after_days')}<input className="input mt-1 w-28" data-testid="other-trip-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
      <label className="block text-sm">{t('settingsOther.escalate_en')}<textarea className="input mt-1 w-full" dir="ltr" rows={2} data-testid="other-trip-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
      <label className="block text-sm">{t('settingsOther.escalate_ar')}<textarea className="input mt-1 w-full" dir="rtl" rows={2} data-testid="other-trip-ar" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
      {saveBtn('trip', { slug: 'trip-settings', body: { red_after_days: n, escalate_en: en.trim(), escalate_ar: ar.trim() }, version: d.trip_settings.version }, !ok)}
    </>
  ));
}

function OmCard({ d, card, saveBtn, t }: CardProps) {
  const [assigned, setAssigned] = useState(d.om_team_assigned);
  return card('om', (
    <>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="other-om-assigned" checked={assigned} onChange={(e) => setAssigned(e.target.checked)} />{t('settingsOther.assigned')}</label>
      {saveBtn('om', { slug: 'om-team-assigned', body: { assigned } })}
    </>
  ));
}

function TzCard({ d, card, saveBtn, t }: CardProps) {
  const [tz, setTz] = useState(d.calc_timezone);
  return card('tz', (
    <>
      <label className="block text-sm">{t('settingsOther.timezone')}<input className="input mt-1 w-56 font-mono" dir="ltr" data-testid="other-tz-value" value={tz} onChange={(e) => setTz(e.target.value)} /></label>
      {saveBtn('tz', { slug: 'calc-timezone', body: { timezone: tz.trim() } }, tz.trim() === '')}
    </>
  ));
}

function ExclCard({ d, card, saveBtn, t }: CardProps) {
  const [exclude, setExclude] = useState(d.exclude_overrides);
  return card('excl', (
    <>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="other-excl-value" checked={exclude} onChange={(e) => setExclude(e.target.checked)} />{t('settingsOther.excluded')}</label>
      {saveBtn('excl', { slug: 'exclude-overrides', body: { exclude } })}
    </>
  ));
}

function AuditMapCard({ d, card, saveBtn, t }: CardProps) {
  const [text, setText] = useState(Object.entries(d.audit_entity_modules).map(([k, v]) => `${k}=${v}`).join('\n'));
  const lines = text.split('\n').map((x) => x.trim()).filter(Boolean);
  const bad = lines.some((x) => !x.includes('=') || x.split('=')[0]!.trim() === '' || (x.split('=')[1] ?? '').trim() === '');
  const map = Object.fromEntries(lines.map((x) => { const i = x.indexOf('='); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
  return card('amap', (
    <>
      <label className="block text-sm">{t('settingsOther.amap_lines')}<textarea className="input mt-1 w-full font-mono" dir="ltr" rows={6} data-testid="other-amap-items" value={text} onChange={(e) => setText(e.target.value)} /></label>
      {saveBtn('amap', { slug: 'audit-entity-modules', body: { map } }, bad)}
    </>
  ));
}

function KnobCard({ id, slug, value, min, max, card, saveBtn, t }: { id: string; slug: string; value: number; min: number; max: number; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [text, setText] = useState(String(value));
  const n = Number(text);
  const ok = Number.isInteger(n) && n >= min && n <= max;
  return card(id, (
    <>
      <label className="block text-sm">{t(`settingsOther.${id}_label`)}<input className="input mt-1 w-28" data-testid={`other-${id}-value`} inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} /></label>
      {saveBtn(id, { slug, body: { value: n } }, !ok)}
    </>
  ));
}
