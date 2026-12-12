import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePmoConnectors, usePmoErrorStates, usePmoWiring, useUpdatePmoConnector, useVerifyPmoWiring, type PmoConnectorHealth, type PmoConnectorState } from '@/api/pmoIntegration';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors } from '@/lib/fields';

/**
 * Settings > Screens > PMO integration (PMO-15, migration 9614): the connector registry, the
 * wiring verification checklist and the unified error states. A connector is pending while its
 * source PR is open and unmerged; a module or link is verified only when its database probes
 * exist. Anything not verified shows as data-unavailable — never as zero — so the PMO dashboard
 * can never silently show wrong data. Changing a connector state is a settings-admin change with
 * a reason and one audit row.
 */
const STATES: PmoConnectorState[] = ['pending', 'active', 'paused', 'down', 'not_configured'];
const HEALTHS: PmoConnectorHealth[] = ['ok', 'degraded', 'down', 'unknown'];

export function PmoIntegrationSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const connectorsQ = usePmoConnectors(), wiringQ = usePmoWiring(), errorsQ = usePmoErrorStates();
  const verify = useVerifyPmoWiring();
  const [key, setKey] = useState('erp');
  const [state, setState] = useState<PmoConnectorState>('pending');
  const [health, setHealth] = useState<PmoConnectorHealth>('unknown');
  const [open, setOpen] = useState(false);
  const save = useUpdatePmoConnector(key);
  if (!connectorsQ.data || !wiringQ.data || !errorsQ.data) {
    return <section className="card p-4" data-testid="page-pmo-integration"><QueryFallback queries={[connectorsQ, wiringQ, errorsQ]} testid="pmo-integration-loading" /></section>;
  }
  const connectors = connectorsQ.data;
  const wiring = wiringQ.data;
  const errors = errorsQ.data;
  const chosen = connectors.find((c) => c.key === key) ?? connectors[0];
  const errs = fieldErrors(save.error);
  const statusLabel = (s: string) => t(`pmoIntegration.status_${s}`, { defaultValue: s });
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmo-integration">
      <h2 className="font-bold">{t('pmoIntegration.title')}</h2>
      <p className="text-sm text-mute">{t('pmoIntegration.note')}</p>
      <p className="text-sm" data-testid="pmo-integration-gaps">{t('pmoIntegration.gaps', { count: wiring.gaps })}</p>
      {errors.unavailable && (
        <p className="text-sm text-lateInk" data-testid="pmo-integration-unavailable">{t('pmoIntegration.unavailable')}</p>
      )}

      <h3 className="font-semibold">{t('pmoIntegration.connectors')}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start"><th className="text-start">{t('pmoIntegration.col_connector')}</th><th className="text-start">{t('pmoIntegration.col_source')}</th><th className="text-start">{t('pmoIntegration.col_state')}</th><th className="text-start">{t('pmoIntegration.col_health')}</th><th className="text-start">{t('pmoIntegration.col_error')}</th></tr></thead>
          <tbody>
            {connectors.map((c) => (
              <tr key={c.key} data-testid={`pmo-connector-${c.key}`}>
                <td className="font-semibold">{c.display_name_en}</td>
                <td>{c.source_ref ?? (c.source_pr ? `#${c.source_pr}` : '-')}</td>
                <td>{statusLabel(c.state)}</td>
                <td>{statusLabel(c.health)}</td>
                <td>{c.error_code ? `${c.error_code}: ${c.error_message ?? ''}` : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="font-semibold">{t('pmoIntegration.wiring')}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start"><th className="text-start">{t('pmoIntegration.col_module')}</th><th className="text-start">{t('pmoIntegration.col_pr')}</th><th className="text-start">{t('pmoIntegration.col_status')}</th><th className="text-start">{t('pmoIntegration.col_detail')}</th></tr></thead>
          <tbody>
            {wiring.modules.map((m) => (
              <tr key={m.key} data-testid={`pmo-module-${m.key}`}>
                <td className="font-semibold">{m.title}</td>
                <td>#{m.pr}</td>
                <td>{statusLabel(m.status)}</td>
                <td>{m.detail}</td>
              </tr>
            ))}
            {wiring.links.map((l) => (
              <tr key={l.key} data-testid={`pmo-link-${l.key}`}>
                <td>{l.from} → {l.to}</td>
                <td>-</td>
                <td>{statusLabel(l.status)}</td>
                <td>{l.via}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn" data-testid="pmo-integration-verify" disabled={verify.isPending} onClick={() => verify.mutate()}>{t('pmoIntegration.verify')}</button>
      {verify.isError && <p role="alert" className="text-xs text-lateInk">{errText(verify.error, t)}</p>}

      <h3 className="font-semibold">{t('pmoIntegration.change_state')}</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">{t('pmoIntegration.col_connector')}
          <select className="input ms-2" data-testid="pmo-integration-pick" value={key} onChange={(e) => { setKey(e.target.value); const c = connectors.find((x) => x.key === e.target.value); if (c) { setState(c.state); setHealth(c.health); } }}>
            {connectors.map((c) => <option key={c.key} value={c.key}>{c.display_name_en}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('pmoIntegration.col_state')}
          <select className="input ms-2" data-testid="pmo-integration-state" value={state} onChange={(e) => setState(e.target.value as PmoConnectorState)}>
            {STATES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('pmoIntegration.col_health')}
          <select className="input ms-2" data-testid="pmo-integration-health" value={health} onChange={(e) => setHealth(e.target.value as PmoConnectorHealth)}>
            {HEALTHS.map((h) => <option key={h} value={h}>{statusLabel(h)}</option>)}
          </select>
        </label>
        <button className="btn btn-accent" data-testid="pmo-integration-save" onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <p className="text-xs text-mute">{t('pmoIntegration.change_note')}</p>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <UnsavedGuard scope="settings" dirty={!!chosen && (state !== chosen.state || health !== chosen.health)} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ reason, state, health, error_code: state === 'active' && health === 'ok' ? null : chosen.error_code, error_message: chosen.error_message }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmo-integration-dialog" title={t('pmoIntegration.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ reason, state, health, error_code: state === 'active' && health === 'ok' ? null : chosen.error_code, error_message: chosen.error_message }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
