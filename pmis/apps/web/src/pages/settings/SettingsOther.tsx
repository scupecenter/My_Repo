import { ListChecks } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useGapPut, useGapSettings, type GapSettings } from '@/api/settingsGap';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';
import { isAdmin } from '@/lib/perm';

type Pending = { slug: string; body: Record<string, unknown>; version?: number; title: string } | null;

/**
 * Settings > Data > Other settings (settings editable-values audit, migration 3990). The ten non-security seeded settings that had no
 * editor before, one card each. Every save needs a reason and goes through the audited door of the card; the approval digest and the
 * field trip card also send If-Match. The security-classified keys of the audit stay code-only. System administrators only.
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
    <div>{canEdit && <button type="button" className="btn" data-testid={`other-save-${id}`} disabled={disabled} onClick={() => { put.reset(); setPending({ ...p, title: t(`settingsOther.${id}_title`) }); }}>{t('settingsOther.save')}</button>}</div>
  );
  return (
    <section className="space-y-4" data-testid="page-settings-other">
      <div className="card space-y-2 p-4">
        <h2 className="flex items-center gap-2 font-bold"><ListChecks size={16} aria-hidden />{t('settingsOther.title')}</h2>
        <p className="text-sm text-mute">{t('settingsOther.note')}</p>
      </div>
      <DigestCard d={d} card={card} saveBtn={saveBtn} t={t} />
      <ListCard id="gate_tasks" value={d.gate_lock_exempt_tasks} slug="gate-lock-exempt-tasks" card={card} saveBtn={saveBtn} t={t} />
      <ListCard id="milestones" value={d.milestone_ge_gate} slug="milestone-ge-gate" card={card} saveBtn={saveBtn} t={t} />
      <ListCard id="factors" value={d.health_approved_factors} slug="health-approved-factors" card={card} saveBtn={saveBtn} t={t} />
      <ListCard id="roles" value={d.manual_items_roles} slug="manual-items-roles" card={card} saveBtn={saveBtn} t={t} />
      <DaysCard d={d} card={card} saveBtn={saveBtn} t={t} />
      <FormsCard d={d} card={card} saveBtn={saveBtn} t={t} />
      <MasterStatusCard d={d} card={card} saveBtn={saveBtn} t={t} />
      <TripCard d={d} card={card} saveBtn={saveBtn} t={t} />
      <OmCard d={d} card={card} saveBtn={saveBtn} t={t} />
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

function useDraft<T>(value: T, toText: (v: T) => string): [string, (s: string) => void] {
  const [s, setS] = useState(() => toText(value));
  useEffect(() => setS(toText(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return [s, setS];
}

function DigestCard({ d, card, saveBtn, t }: { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [enabled, setEnabled] = useState(d.approval_digest.enabled);
  const [days, setDays] = useDraft(d.approval_digest.stale_days, String);
  useEffect(() => setEnabled(d.approval_digest.enabled), [d.approval_digest.enabled]);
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
  const [text, setText] = useDraft(value, (v) => v.join('\n'));
  const items = text.split('\n').map((s) => s.trim()).filter(Boolean);
  return card(id, (
    <>
      <label className="block text-sm">{t('settingsOther.items')}<textarea className="input mt-1 w-full font-mono" dir="ltr" rows={4} data-testid={`other-${id}-items`} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {saveBtn(id, { slug, body: { items } })}
    </>
  ));
}

function DaysCard({ d, card, saveBtn, t }: { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [days, setDays] = useDraft(d.drafts_retention_days, String);
  const n = Number(days);
  const ok = Number.isInteger(n) && n >= 1 && n <= 365;
  return card('drafts', (
    <>
      <label className="block text-sm">{t('settingsOther.days')}<input className="input mt-1 w-28" data-testid="other-drafts-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
      {saveBtn('drafts', { slug: 'drafts-retention', body: { days: n } }, !ok)}
    </>
  ));
}

function FormsCard({ d, card, saveBtn, t }: { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T }) {
  const rows = (['DN', 'RN', 'PAC'] as const).map((f) => {
    const [v, setV] = useDraft(d.form_blank_rows[f], String);
    const n = Number(v);
    const ok = Number.isInteger(n) && n >= 0 && n <= 20;
    return { f, v, setV, n, ok };
  });
  return card('forms', (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.f} className="flex items-end gap-2">
          <label className="block text-sm"><span className="font-mono" dir="ltr">{r.f}</span><input className="input mt-1 w-24" data-testid={`other-forms-${r.f}`} inputMode="numeric" value={r.v} onChange={(e) => r.setV(e.target.value)} /></label>
          {saveBtn(`forms-${r.f}`, { slug: 'form-blank-rows', body: { form: r.f, rows: r.n } }, !r.ok)}
        </div>
      ))}
    </div>
  ));
}

function MasterStatusCard({ d, card, saveBtn, t }: { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [open, setOpen] = useDraft(d.master_order_status_derived.open, (v) => v);
  const [completed, setCompleted] = useDraft(d.master_order_status_derived.completed, (v) => v);
  const [cf, setCf] = useDraft(d.master_order_status_derived.completion_field, (v) => v ?? '');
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

function TripCard({ d, card, saveBtn, t }: { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [days, setDays] = useDraft(d.trip_settings.red_after_days, String);
  const [en, setEn] = useDraft(d.trip_settings.escalate_en, (v) => v);
  const [ar, setAr] = useDraft(d.trip_settings.escalate_ar, (v) => v);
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

function OmCard({ d, card, saveBtn, t }: { d: GapSettings; card: CardFn; saveBtn: SaveFn; t: T }) {
  const [assigned, setAssigned] = useState(d.om_team_assigned);
  useEffect(() => setAssigned(d.om_team_assigned), [d.om_team_assigned]);
  return card('om', (
    <>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="other-om-assigned" checked={assigned} onChange={(e) => setAssigned(e.target.checked)} />{t('settingsOther.assigned')}</label>
      {saveBtn('om', { slug: 'om-team-assigned', body: { assigned } })}
    </>
  ));
}
