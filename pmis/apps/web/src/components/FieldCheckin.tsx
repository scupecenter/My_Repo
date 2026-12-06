import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildCrewCheckin, canCompleteFieldWork, normalizeFieldCheckinSettings, verifyCustomerSignoff,
  type FieldCheckinSettings, type Gate, type GpsFix,
} from '@/lib/fieldCheckin';
import type { LatLon } from '@/lib/geoDistance';

export type FieldCheckinQueue = (kind: 'crew_checkin' | 'customer_signoff' | 'field_completion', payload: Record<string, unknown>, label: string) => void;

/**
 * GAP2-11: geofenced crew check-in + customer sign-off in Field mode.
 * Pure gates live in lib/fieldCheckin; this panel only collects the inputs,
 * reads the device position on demand (never kept), and hands verified
 * payloads to the caller, which queues them in the field outbox. Nothing
 * here touches the network, so it works without a connection.
 */
export function FieldCheckin({ siteId, site, crewSeed, settings, onQueue }: {
  siteId: string;
  site: LatLon | null;
  crewSeed: string;
  settings?: Partial<FieldCheckinSettings>;
  onQueue: FieldCheckinQueue;
}) {
  const { t } = useTranslation();
  const cfg = normalizeFieldCheckinSettings(settings);
  const [crew, setCrew] = useState(crewSeed);
  const [fix, setFix] = useState<GpsFix | null>(null);
  const [locating, setLocating] = useState(false);
  const [override, setOverride] = useState('');
  const [note, setNote] = useState('');
  const [checkin, setCheckin] = useState<Gate<Record<string, unknown>> | null>(null);
  const [custName, setCustName] = useState('');
  const [custCompany, setCustCompany] = useState('');
  const [custRole, setCustRole] = useState('');
  const [typed, setTyped] = useState('');
  const [consent, setConsent] = useState(false);
  const [summary, setSummary] = useState('');
  const [signoff, setSignoff] = useState<Gate<Record<string, unknown>> | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  if (!cfg.checkin_enabled && !cfg.signoff_required) return null;

  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setErrors(['geofence_no_gps']); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); setFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy_m: p.coords.accuracy, captured_at: new Date(p.timestamp).toISOString() }); },
      () => { setLocating(false); setFix(null); setErrors(['geofence_no_gps']); },
      { timeout: 10000, maximumAge: 0, enableHighAccuracy: true },
    );
  };

  const doCheckin = () => {
    const gate = buildCrewCheckin({
      site_id: siteId, crew_member_ids: crew.split(/[,\n]/), site, fix,
      override_reason: override, note,
    }, cfg);
    setCheckin(gate);
    setErrors(gate.ok ? [] : gate.errors);
    if (gate.ok) onQueue('crew_checkin', gate.payload, t('field.k_crew_checkin'));
  };

  const doSignoff = () => {
    const gate = verifyCustomerSignoff({
      site_id: siteId, customer_name: custName, customer_company: custCompany,
      customer_role: custRole, typed_signature: typed, consent, work_summary: summary,
    }, cfg);
    setSignoff(gate);
    setErrors(gate.ok ? [] : gate.errors);
    if (gate.ok) onQueue('customer_signoff', gate.payload, t('field.k_customer_signoff'));
  };

  const doComplete = () => {
    const gate = canCompleteFieldWork(checkin, signoff, cfg);
    setErrors(gate.ok ? [] : gate.errors);
    if (gate.ok) onQueue('field_completion', gate.payload, t('field.k_field_completion'));
  };

  const input = 'input mt-1 w-full';
  return (
    <div className="space-y-4 rounded-xl border border-line bg-card2 p-3" data-testid="field-checkin-panel">
      <h3 className="text-sm font-semibold">{t('field.ci_title')}</h3>
      {errors.length > 0 && (
        <ul role="alert" className="space-y-1 text-sm text-lateInk" data-testid="field-ci-errors">
          {errors.map((e) => <li key={e}>{t(`field.ci_e_${e}`, { defaultValue: e })}</li>)}
        </ul>
      )}
      {cfg.checkin_enabled && (
        <section className="space-y-2" data-testid="field-ci-checkin">
          <label className="block text-sm">{t('field.ci_crew')}
            <input className={input} data-testid="field-ci-crew" value={crew} onChange={(e) => setCrew(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn text-sm" data-testid="field-ci-locate" disabled={locating} onClick={locate}>
              {locating ? t('field.nearest_busy') : t('field.ci_locate')}
            </button>
            {fix && <span className="text-sm text-mute" data-testid="field-ci-fix">{fix.lat.toFixed(5)}, {fix.lon.toFixed(5)}{fix.accuracy_m != null ? ` ±${Math.round(fix.accuracy_m)}m` : ''}</span>}
          </div>
          {cfg.allow_outside_override_with_reason && (
            <label className="block text-sm">{t('field.ci_override')}
              <input className={input} data-testid="field-ci-override" value={override} onChange={(e) => setOverride(e.target.value)} />
            </label>
          )}
          <label className="block text-sm">{t('field.ns_note')}
            <input className={input} data-testid="field-ci-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="button" className="btn btn-accent text-sm" data-testid="field-ci-checkin-btn" onClick={doCheckin}>{t('field.ci_checkin')}</button>
          {checkin?.ok && <p className="text-sm text-ok" data-testid="field-ci-checkin-ok">{t('field.ci_queued')}</p>}
        </section>
      )}
      {cfg.signoff_required && (
        <section className="space-y-2 border-t border-line pt-3" data-testid="field-ci-signoff">
          <h4 className="text-sm font-semibold">{t('field.ci_signoff_title')}</h4>
          <label className="block text-sm">{t('field.ci_cust_name')}
            <input className={input} data-testid="field-ci-cust-name" value={custName} onChange={(e) => setCustName(e.target.value)} />
          </label>
          {cfg.require_customer_company && (
            <label className="block text-sm">{t('field.ci_cust_company')}
              <input className={input} data-testid="field-ci-cust-company" value={custCompany} onChange={(e) => setCustCompany(e.target.value)} />
            </label>
          )}
          {cfg.require_customer_role && (
            <label className="block text-sm">{t('field.ci_cust_role')}
              <input className={input} data-testid="field-ci-cust-role" value={custRole} onChange={(e) => setCustRole(e.target.value)} />
            </label>
          )}
          <label className="block text-sm">{t('field.ci_summary')}
            <input className={input} data-testid="field-ci-summary" value={summary} onChange={(e) => setSummary(e.target.value)} />
          </label>
          {cfg.require_typed_signature && (
            <label className="block text-sm">{t('field.ci_typed')}
              <input className={input} data-testid="field-ci-typed" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
          )}
          {cfg.require_consent && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="field-ci-consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              {t('field.ci_consent')}
            </label>
          )}
          <button type="button" className="btn btn-accent text-sm" data-testid="field-ci-signoff-btn" onClick={doSignoff}>{t('field.ci_signoff')}</button>
          {signoff?.ok && <p className="text-sm text-ok" data-testid="field-ci-signoff-ok">{t('field.ci_queued')}</p>}
        </section>
      )}
      <button type="button" className="btn text-sm" data-testid="field-ci-complete-btn" onClick={doComplete}>{t('field.ci_complete')}</button>
    </div>
  );
}
