import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePmiUncertaintySettings, useSavePmiUncertaintySettings, useSimulatePmiUncertainty, type PmiUncertaintyResult, type PmiUncertaintySettings } from '@/api/pmoBaseline';

/**
 * PMI uncertainty simulation (12113) inside PMO baseline settings: dry
 * Monte Carlo/PERT over referenced drivers. It never changes the
 * baseline; adopting a result stays with the change/tolerance doors.
 * Hidden while the admin setting is off.
 */
export function PmiUncertaintyCard() {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const settings = usePmiUncertaintySettings();
  const simulate = useSimulatePmiUncertainty();
  const saveSettings = useSavePmiUncertaintySettings();
  const [baselineRef, setBaselineRef] = useState('');
  const [target, setTarget] = useState('');
  const [drivers, setDrivers] = useState('[{"id":"d1","label":"Driver 1","kind":"duration_days","optimistic":10,"most_likely":14,"pessimistic":24}]');
  const cfg: PmiUncertaintySettings | undefined = settings.data;
  const result: PmiUncertaintyResult | undefined = simulate.data;
  void result;
  if (!cfg) return null;
  if (!cfg.enabled) {
    return cfg.can_edit ? (
      <section className="card space-y-3 p-4" data-testid="pmi-uncertainty">
        <h3 className="font-bold">{ar ? 'محاكاة عدم اليقين PMI (جافة)' : 'PMI uncertainty simulation (dry)'}</h3>
        <button type="button" className="btn" data-testid="pmi-unc-enable" disabled={saveSettings.isPending}
          onClick={() => saveSettings.mutate({ version: cfg.version, reason: 'Enable PMI uncertainty simulation',
            settings: { enabled: true, default_iterations: cfg.default_iterations,
              max_iterations: cfg.max_iterations, max_drivers: cfg.max_drivers,
              confidence_levels: cfg.confidence_levels, default_confidence: cfg.default_confidence,
              distribution: cfg.distribution, sensitivity_enabled: cfg.sensitivity_enabled,
              ask_context_enabled: cfg.ask_context_enabled, mobile_enabled: cfg.mobile_enabled,
              notify_on_breach: cfg.notify_on_breach } })}>
          {ar ? 'تفعيل' : 'Enable'}
        </button>
      </section>
    ) : null;
  }
  return (
    <section className="card space-y-3 p-4" data-testid="pmi-uncertainty">
      <h3 className="font-bold">{ar ? 'محاكاة عدم اليقين PMI (جافة)' : 'PMI uncertainty simulation (dry)'}</h3>
      <p className="text-sm text-mute">{ar
        ? 'محاكاة مونتي كارلو وPERT دون تغيير خط الأساس أبدًا.'
        : 'Monte Carlo and PERT without ever changing the baseline.'}</p>
      <label className="block text-sm">{ar ? 'مرجع خط الأساس' : 'Baseline ref'}
        <input className="input mt-1 block" data-testid="pmi-unc-baseline" value={baselineRef} onChange={(e) => setBaselineRef(e.target.value)} />
      </label>
      <label className="block text-sm">{ar ? 'الهدف' : 'Target'}
        <input type="number" className="input mt-1 block" data-testid="pmi-unc-target" value={target} onChange={(e) => setTarget(e.target.value)} />
      </label>
      <label className="block text-sm">{ar ? 'العوامل (JSON)' : 'Drivers (JSON)'}
        <textarea className="input mt-1 block w-full" data-testid="pmi-unc-drivers" rows={4} value={drivers} onChange={(e) => setDrivers(e.target.value)} />
      </label>
      <button type="button" className="btn btn-primary" data-testid="pmi-unc-run" disabled={!baselineRef || simulate.isPending}
        onClick={() => {
          let parsed: unknown = [];
          try { parsed = JSON.parse(drivers); } catch { parsed = []; }
          simulate.mutate({ baseline_ref: baselineRef, unit: 'days', drivers: parsed,
            ...(target ? { target: Number(target) } : {}) });
        }}>
        {ar ? 'تشغيل المحاكاة الجافة' : 'Run dry simulation'}
      </button>
      {simulate.data && (
        <div className="text-sm space-y-1" data-testid="pmi-unc-result">
          <p>PERT {simulate.data.pert.expected} ± {simulate.data.pert.sigma} · P{simulate.data.confidence} {simulate.data.value_at_confidence}
            {' '}· {ar ? 'احتياطي' : 'contingency'} {simulate.data.contingency}</p>
          <p>{Object.entries(simulate.data.percentiles).map(([k, v]) => `${k.toUpperCase()} ${v}`).join(' · ')}</p>
          <ul>{simulate.data.sensitivity.map((s) => (
            <li key={s.driver_id}>{s.label}: {s.correlation}</li>
          ))}</ul>
          <p className="text-xs text-mute">{ar ? 'خط الأساس لم يتغير' : 'Baseline unchanged'} · {simulate.data.baseline_ref}</p>
        </div>
      )}
    </section>
  );
}
