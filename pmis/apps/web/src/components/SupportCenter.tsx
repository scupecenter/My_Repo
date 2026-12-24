import { LifeBuoy } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCreateTicket, useDiagnosticsPreview, useSaveSupportCenter, useSetWebhookSecret,
  useSupportCenter, useSupportTickets, useTicketAttachment, useTicketDelivery, useTicketTransition, type SupportCenterState,
} from '@/api/supportCenter';
import { BreakGlassPanel } from '@/components/BreakGlassPanel';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const NEXT: Record<string, string[]> = {
  draft: ['sent'], sent: ['acknowledged', 'in_progress'], acknowledged: ['in_progress', 'resolved'],
  in_progress: ['resolved'], resolved: ['closed'], closed: [],
};

/**
 * Administration/Settings > Security > Support Center (999684): company
 * contact, ticketing/delivery/diagnostics/attachment/redaction settings,
 * webhook secret (vault, write-only), tickets with P1-P4 and the full state
 * machine, and break-glass. Sensitive switches are off by default.
 */
export function SupportCenter() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSupportCenter();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const tickets = useSupportTickets(scope);
  const save = useSaveSupportCenter(), secret = useSetWebhookSecret();
  const create = useCreateTicket(), transition = useTicketTransition(), preview = useDiagnosticsPreview();
  const attach = useTicketAttachment(), deliver = useTicketDelivery();
  const [draft, setDraft] = useState<SupportCenterState | null>(null);
  const [pending, setPending] = useState<'save' | 'secret' | null>(null);
  const [secretValue, setSecretValue] = useState('');
  const [form, setForm] = useState({ title: '', body: '', category: 'bug', priority: 'P3' });
  const [bundle, setBundle] = useState<Record<string, unknown> | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="support-center-loading" />;
  const cur = q.data;
  const v = draft ?? cur;
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);
  const settingsPayload = () => ({
    company_name: v.company_name, email: v.email, phone: v.phone, whatsapp: v.whatsapp,
    working_hours: v.working_hours, portal_url: v.portal_url, emergency_note: v.emergency_note,
    ticketing: v.ticketing, delivery: v.delivery, diagnostics: v.diagnostics, attachment: v.attachment,
    ...(v.admin ? { webhook: v.admin.webhook, roles: v.admin.roles, redact: v.admin.redact, break_glass: v.admin.break_glass } : {}),
  });

  return (
    <section className="card space-y-5 p-4" data-testid="page-support-center">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><LifeBuoy size={16} aria-hidden />{t('supportcenter.title')}</h2>
        <p className="text-sm text-mute">{t('supportcenter.note')}</p>
        {cur.emergency_note && <p className="text-sm font-semibold" data-testid="support-emergency">{cur.emergency_note}</p>}
        <p className="text-sm text-mute">
          {[cur.company_name, cur.email, cur.phone, cur.whatsapp, cur.working_hours].filter(Boolean).join(' · ')}
          {cur.portal_url && <> · <a href={cur.portal_url} target="_blank" rel="noreferrer">{t('supportcenter.portal')}</a></>}
        </p>
      </div>

      {cur.can_admin && (
        <div className="space-y-3 border-t border-line pt-4 text-sm">
          <h3 className="font-semibold">{t('supportcenter.settings')}</h3>
          <div className="grid gap-2 md:grid-cols-2">
            {(['company_name', 'email', 'phone', 'whatsapp', 'working_hours', 'portal_url', 'emergency_note'] as const).map((k) => (
              <label key={k}>{t(`supportcenter.${k}`)}
                <input className="input ms-2" data-testid={`support-${k}`} value={v[k]}
                  onChange={(e) => setDraft({ ...v, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" data-testid="support-ticketing-enabled" checked={v.ticketing.enabled}
                onChange={(e) => setDraft({ ...v, ticketing: { ...v.ticketing, enabled: e.target.checked } })} />
              {t('supportcenter.ticketing_enabled')}
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" data-testid="support-delivery-enabled" checked={v.delivery.enabled}
                onChange={(e) => setDraft({ ...v, delivery: { ...v.delivery, enabled: e.target.checked } })} />
              {t('supportcenter.delivery_enabled')}
            </label>
            <label>{t('supportcenter.delivery_mode')}
              <select className="input ms-2" data-testid="support-delivery-mode" value={v.delivery.mode}
                onChange={(e) => setDraft({ ...v, delivery: { ...v.delivery, mode: e.target.value, modes: e.target.value === 'multi' ? ['email', 'webhook', 'airgapped_file'] : [e.target.value] } })}>
                {['email', 'webhook', 'airgapped_file', 'multi'].map((m) => <option key={m} value={m}>{t(`supportcenter.mode_${m}`)}</option>)}
              </select>
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" data-testid="support-diagnostics-enabled" checked={v.diagnostics.enabled}
                onChange={(e) => setDraft({ ...v, diagnostics: { ...v.diagnostics, enabled: e.target.checked } })} />
              {t('supportcenter.diagnostics_enabled')}
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" data-testid="support-scan-required" checked={v.attachment.scan_required}
                onChange={(e) => setDraft({ ...v, attachment: { ...v.attachment, scan_required: e.target.checked } })} />
              {t('supportcenter.scan_required')}
            </label>
          </div>
          {v.admin && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" data-testid="support-webhook-enabled" checked={v.admin.webhook.enabled}
                  onChange={(e) => setDraft({ ...v, admin: { ...v.admin!, webhook: { ...v.admin!.webhook, enabled: e.target.checked } } })} />
                {t('supportcenter.webhook_enabled')}
              </label>
              <label>{t('supportcenter.webhook_url')}
                <input className="input ms-2 w-80 max-w-full" data-testid="support-webhook-url" dir="ltr" value={v.admin.webhook.url}
                  onChange={(e) => setDraft({ ...v, admin: { ...v.admin!, webhook: { ...v.admin!.webhook, url: e.target.value } } })} />
              </label>
              <span className="text-mute">{v.admin.webhook_secret_set ? t('supportcenter.secret_set') : t('supportcenter.secret_missing')}</span>
              <button className="btn" data-testid="support-secret" onClick={() => setPending('secret')}>{t('supportcenter.set_secret')}</button>
            </div>
          )}
          <button className="btn btn-accent" data-testid="support-center-save" onClick={() => setPending('save')}>{t('supportcenter.save')}</button>
        </div>
      )}

      <div className="space-y-3 border-t border-line pt-4 text-sm">
        <h3 className="font-semibold">{t('supportcenter.new_ticket')}</h3>
        {!cur.ticketing.enabled && <p className="text-mute" data-testid="support-ticketing-off">{t('supportcenter.ticketing_off')}</p>}
        <label className="block">{t('supportcenter.ticket_title')}
          <input className="input ms-2 w-96 max-w-full" data-testid="ticket-title" value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </label>
        <label className="block">{t('supportcenter.ticket_body')}
          <textarea className="input ms-2 w-96 max-w-full" data-testid="ticket-body" rows={4} value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-3">
          <label>{t('supportcenter.category')}
            <select className="input ms-2" data-testid="ticket-category" value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {cur.ticketing.categories.map((c) => <option key={c} value={c}>{t(`supportcenter.cat_${c}`)}</option>)}
            </select>
          </label>
          <label>{t('supportcenter.priority')}
            <select className="input ms-2" data-testid="ticket-priority" value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {['P1', 'P2', 'P3', 'P4'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <button className="btn" data-testid="ticket-diagnostics" disabled={!cur.diagnostics.enabled}
            onClick={() => preview.mutate({ context: { page: window.location.pathname } },
              { onSuccess: (r) => setBundle(r.bundle) })}>
            {t('supportcenter.diagnostics_preview')}
          </button>
          <button className="btn btn-accent" data-testid="ticket-create"
            disabled={!cur.ticketing.enabled || form.title.trim().length < 3 || form.body.trim().length < 3}
            onClick={() => create.mutate({ ...form, context: { page: window.location.pathname }, diagnostics: bundle ?? undefined },
              { onSuccess: (r) => { toast(r.ref); setForm({ title: '', body: '', category: 'bug', priority: 'P3' }); setBundle(null); } })}>
            {t('supportcenter.create_draft')}
          </button>
        </div>
        {bundle && (
          <pre className="max-h-64 overflow-auto rounded bg-surface p-2 text-xs" data-testid="diagnostics-bundle" dir="ltr">
            {JSON.stringify(bundle, null, 2)}
          </pre>
        )}
        {err(create) && <p className="text-danger">{err(create)}</p>}
        {err(attach) && <p className="text-danger">{err(attach)}</p>}
        {err(deliver) && <p className="text-danger">{err(deliver)}</p>}
      </div>

      <div className="space-y-2 border-t border-line pt-4 text-sm">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold">{t('supportcenter.tickets')}</h3>
          <button className="btn" data-testid="tickets-mine" onClick={() => setScope('mine')}>{t('supportcenter.mine')}</button>
          {cur.can_admin && <button className="btn" data-testid="tickets-all" onClick={() => setScope('all')}>{t('supportcenter.all')}</button>}
        </div>
        <ul className="space-y-2" data-testid="ticket-list">
          {(tickets.data ?? []).map((ticket) => (
            <li key={ticket.id} className="rounded border border-line p-2" data-testid={`ticket-${ticket.ref}`}>
              <span className="font-semibold" dir="ltr">{ticket.ref}</span>{' '}
              <span className="chip">{ticket.priority}</span>{' '}
              <span className="chip">{t(`supportcenter.status_${ticket.status}`)}</span>{' '}
              <span>{ticket.title}</span>
              <span className="ms-2 inline-flex gap-1">
                {(NEXT[ticket.status] ?? []).map((to) => (
                  <button key={to} className="btn" data-testid={`ticket-${ticket.ref}-to-${to}`}
                    onClick={() => transition.mutate({ id: ticket.id, to })}>
                    {t(`supportcenter.to_${to}`)}
                  </button>
                ))}
              </span>
              {ticket.deliveries.length > 0 && (
                <span className="block text-mute">{ticket.deliveries.map((d) => `${d.channel}:${d.status}`).join(' · ')}</span>
              )}
              {ticket.attachments.length > 0 && (
                <span className="block text-mute">{ticket.attachments.map((a) => `${a.file_name} (${a.scan_status})`).join(' · ')}</span>
              )}
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <label className="btn">
                  {t('supportcenter.attachment')}
                  <input type="file" className="hidden" data-testid={`ticket-${ticket.ref}-attachment`}
                    accept=".png,.jpg,.jpeg,.pdf,.txt,.log,.json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => attach.mutate(
                        { id: ticket.id, file_name: file.name, content_base64: String(reader.result).split(',')[1] ?? '' },
                        { onSuccess: () => toast(file.name) });
                      reader.readAsDataURL(file);
                      e.target.value = '';
                    }} />
                </label>
                <button className="btn" data-testid={`ticket-${ticket.ref}-deliver`}
                  onClick={() => deliver.mutate({ id: ticket.id }, {
                    onSuccess: (r) => {
                      const air = r.deliveries.find((d) => d.channel === 'airgapped_file' && d.detail?.content_base64);
                      if (air?.detail?.content_base64) {
                        const a = document.createElement('a');
                        a.href = `data:application/json;base64,${air.detail.content_base64}`;
                        a.download = air.detail.file_name ?? `${ticket.ref}.json`;
                        a.click();
                      }
                      toast(ticket.ref);
                    },
                  })}>
                  {t('supportcenter.deliver')}
                </button>
              </span>
            </li>
          ))}
        </ul>
        {(tickets.data ?? []).length === 0 && <p className="text-mute">{t('supportcenter.no_tickets')}</p>}
      </div>

      {cur.can_admin && <BreakGlassPanel />}

      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ reason, settings: settingsPayload() }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {pending === 'save' && (
        <FormDialog open onClose={() => setPending(null)} testid="support-center-dialog" title={t('supportcenter.title')}
          busy={save.isPending} error={err(save)}
          onSubmit={(reason) => save.mutate({ reason, settings: settingsPayload() },
            { onSuccess: () => { toast(t('settings.audited')); setPending(null); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('supportcenter.confirm_save')}</p>
        </FormDialog>
      )}
      {pending === 'secret' && (
        <FormDialog open onClose={() => setPending(null)} testid="support-center-dialog" title={t('supportcenter.set_secret')}
          busy={secret.isPending} error={err(secret)}
          onSubmit={(reason) => secret.mutate({ reason, secret: secretValue },
            { onSuccess: () => { toast(t('settings.audited')); setPending(null); setSecretValue(''); } })}>
          <label className="block text-sm">{t('supportcenter.webhook_secret')}
            <input type="password" className="input ms-2" data-testid="support-webhook-secret" dir="ltr"
              value={secretValue} onChange={(e) => setSecretValue(e.target.value)} />
          </label>
          <p className="text-sm text-mute">{t('supportcenter.secret_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
