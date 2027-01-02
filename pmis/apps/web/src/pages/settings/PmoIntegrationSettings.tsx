import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePmoConnectors, usePmoErrorStates, usePmoWiring, usePmoWiringChecks, useUpdatePmoConnector, useVerifyPmoWiring, type PmoConnectorHealth, type PmoConnectorState } from '@/api/pmoIntegration';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors, fieldErrorId } from '@/lib/fields';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Screens > PMO integration (PMO-15, migration 9614): the connector registry, the
 * wiring verification checklist and the unified error states. A connector's effective
 * state is derived from its live database probe; a module or link is verified only when its probes
 * exist. Anything not verified shows as data-unavailable — never as zero — so the PMO dashboard
 * can never silently show wrong data. Changing a connector state is a settings-admin change with
 * a reason and one audit row.
 */
const STATES: PmoConnectorState[] = ['pending', 'active', 'paused', 'down', 'not_configured'];
const HEALTHS: PmoConnectorHealth[] = ['ok', 'degraded', 'down', 'unknown'];

export function PmoIntegrationSettings() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const toast = useToast();
  const connectorsQ = usePmoConnectors(), wiringQ = usePmoWiring(), errorsQ = usePmoErrorStates(), checksQ = usePmoWiringChecks();
  const verify = useVerifyPmoWiring();
  const [key, setKey] = useState('erp');
  // The form mirrors the chosen connector until the admin edits it: state and
  // health sync from the loaded row, so the screen is never dirty on open.
  const [draft, setDraft] = useState<{ key: string; state: PmoConnectorState; health: PmoConnectorHealth } | null>(null);
  const [open, setOpen] = useState(false);
  const save = useUpdatePmoConnector(key);
  if (!connectorsQ.data || !wiringQ.data || !errorsQ.data) {
    return <section className="card p-4" data-testid="page-pmo-integration"><QueryFallback queries={[connectorsQ, wiringQ, errorsQ]} testid="pmo-integration-loading" /></section>;
  }
  const connectors = connectorsQ.data;
  const wiring = wiringQ.data;
  const errors = errorsQ.data;
  const chosen = connectors.find((c) => c.key === key) ?? connectors[0];
  const state: PmoConnectorState = draft?.key === chosen?.key ? draft.state : (chosen?.state ?? 'pending');
  const health: PmoConnectorHealth = draft?.key === chosen?.key ? draft.health : (chosen?.health ?? 'unknown');
  const setState = (next: PmoConnectorState) => chosen && setDraft({ key: chosen.key, state: next, health });
  const setHealth = (next: PmoConnectorHealth) => chosen && setDraft({ key: chosen.key, state, health: next });
  const nameOf = (c: { display_name_en: string; display_name_ar: string }) => (ar ? c.display_name_ar : c.display_name_en);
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
      <div className="overflow-x-auto text-sm" role="table" aria-label={t('pmoIntegration.connectors')}>
        <div className="grid grid-cols-5 gap-2 font-semibold" role="row"><span>{t('pmoIntegration.col_connector')}</span><span>{t('pmoIntegration.col_source')}</span><span>{t('pmoIntegration.col_state')}</span><span>{t('pmoIntegration.col_health')}</span><span>{t('pmoIntegration.col_error')}</span></div>
        {connectors.map((c) => (
          <div key={c.key} data-testid={`pmo-connector-${c.key}`} className="grid grid-cols-5 gap-2" role="row">
            <span className="font-semibold">{nameOf(c)}</span>
            <span>{c.source_ref ?? (c.source_pr ? `#${c.source_pr}` : '-')}</span>
            <span>{statusLabel(c.state)}</span>
            <span>{statusLabel(c.health)}</span>
            <span>{c.error_code ? `${c.error_code}: ${c.error_message ?? ''}` : '-'}</span>
          </div>
        ))}
      </div>

      <h3 className="font-semibold">{t('pmoIntegration.wiring')}</h3>
      <div className="overflow-x-auto text-sm" role="table" aria-label={t('pmoIntegration.wiring')}>
        <div className="grid grid-cols-4 gap-2 font-semibold" role="row"><span>{t('pmoIntegration.col_module')}</span><span>{t('pmoIntegration.col_pr')}</span><span>{t('pmoIntegration.col_status')}</span><span>{t('pmoIntegration.col_detail')}</span></div>
        {wiring.modules.map((m) => (
          <div key={m.key} data-testid={`pmo-module-${m.key}`} className="grid grid-cols-4 gap-2" role="row">
            <span className="font-semibold">{m.title}</span>
            <span>#{m.pr}</span>
            <span>{statusLabel(m.status)}</span>
            <span>{m.detail}</span>
          </div>
        ))}
        {wiring.links.map((l) => (
          <div key={l.key} data-testid={`pmo-link-${l.key}`} className="grid grid-cols-4 gap-2" role="row">
            <span>{l.from} → {l.to}</span>
            <span>-</span>
            <span>{statusLabel(l.status)}</span>
            <span>{l.via}</span>
          </div>
        ))}
      </div>
      <button type="button" className="btn" data-testid="pmo-integration-verify" disabled={verify.isPending} onClick={() => verify.mutate()}>{t('pmoIntegration.verify')}</button>
      {verify.isError && <p role="alert" className="text-xs text-lateInk">{errText(verify.error, t)}</p>}

      <h3 className="font-semibold">{t('pmoIntegration.checks')}</h3>
      {checksQ.data && checksQ.data.items.length > 0 ? (
        <ul className="space-y-1 text-sm" data-testid="pmo-integration-checks">
          {checksQ.data.items.slice(0, 24).map((r) => (
            <li key={r.id}>{r.checked_at} · {r.kind} {r.item_key} · {statusLabel(r.status)}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-mute" data-testid="pmo-integration-checks-empty">{t('pmoIntegration.checks_empty')}</p>
      )}

      <h3 className="font-semibold">{t('pmoIntegration.change_state')}</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">{t('pmoIntegration.col_connector')}
          <Select className="input ms-2" data-testid="pmo-integration-pick" value={key} onChange={(e) => { setKey(e.target.value); setDraft(null); }}>
            {connectors.map((c) => <option key={c.key} value={c.key}>{nameOf(c)}</option>)}
          </Select>
        </label>
        <label className="text-sm">{t('pmoIntegration.col_state')}
          <Select className="input ms-2" data-testid="pmo-integration-state" value={state} onChange={(e) => setState(e.target.value as PmoConnectorState)}>
            {STATES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </Select>
        </label>
        <label className="text-sm">{t('pmoIntegration.col_health')}
          <Select className="input ms-2" data-testid="pmo-integration-health" value={health} onChange={(e) => setHealth(e.target.value as PmoConnectorHealth)}>
            {HEALTHS.map((h) => <option key={h} value={h}>{statusLabel(h)}</option>)}
          </Select>
        </label>
        <button type="button" className="btn btn-accent" data-testid="pmo-integration-save" onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <p className="text-xs text-mute">{t('pmoIntegration.change_note')}</p>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <UnsavedGuard scope="settings" dirty={!!chosen && (state !== chosen.state || health !== chosen.health)} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ reason, state, health, error_code: state === 'active' && health === 'ok' ? null : chosen.error_code, error_message: chosen.error_message }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmo-integration-dialog" title={t('pmoIntegration.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ reason, state, health, error_code: state === 'active' && health === 'ok' ? null : chosen.error_code, error_message: chosen.error_message }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
