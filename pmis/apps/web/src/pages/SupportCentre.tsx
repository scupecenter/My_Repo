import { LifeBuoy } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  useAttachTicket, useCreateTicket, useDiagnosticsPreview, useSaveSupportSettings,
  useSendTicket, useSupportAdminSettings, useSupportConfig, useSupportTickets, useTransitionTicket,
  type SupportTicket,
} from '@/api/supportCentre';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const CATEGORIES = ['incident', 'question', 'access', 'data', 'performance', 'integration', 'other'];
const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
const NEXT: Record<string, string[]> = {
  draft: [], sent: ['acknowledged'], acknowledged: ['in_progress'],
  in_progress: ['resolved'], resolved: ['closed', 'in_progress'], closed: [],
};

/**
 * Support Centre (items 124-129), reached from Administration > Settings >
 * Security. An operational centre (ticket workflow, deliveries, break-glass),
 * not a schema-driven settings page: it lives with the operational pages,
 * while every support.* key is declared in settings_registry (9704).
 * migration 9704). Contact details come from support.* settings only.
 * Authorized roles open tickets (TKT-YYYY-XXXX, P1-P4, categories, scanned
 * attachments, redacted diagnostics previewed before sending); delivery is
 * email by default, HMAC webhook, air-gapped file, or multi, with DLQ and a
 * file fallback. System Admins also edit the support.* settings here.
 */
export function SupportCentre() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const [params] = useSearchParams();
  const cfg = useSupportConfig();
  const tickets = useSupportTickets();
  const admin = useSupportAdminSettings(cfg.data?.is_system_admin === true);
  const create = useCreateTicket(); const attach = useAttachTicket(); const send = useSendTicket();
  const transition = useTransitionTicket(); const preview = useDiagnosticsPreview(); const save = useSaveSupportSettings();
  const [form, setForm] = useState({ title: '', body: params.get('from') ? `Screen: ${params.get('from')}\n` : '', category: 'incident', priority: 'P3', include_diagnostics: false });
  const [diagPreview, setDiagPreview] = useState<string | null>(null);
  const [pending, setPending] = useState<{ kind: 'send' | 'transition' | 'save'; ticket?: SupportTicket; to?: string } | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  if (!cfg.data) return <QueryFallback queries={[cfg]} testid="support-centre-loading" />;
  const c = cfg.data;
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);
  const diagnostics = () => ({
    path: params.get('from') ?? window.location.pathname, user_agent: navigator.userAgent,
    language: i18n.language, at: new Date().toISOString(),
  });
  const onFile = (ticket: SupportTicket, f: File) => {
    void f.arrayBuffer().then((buf) => {
      let bin = ''; const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      attach.mutate({ id: ticket.id, name: f.name, content_type: f.type || 'application/octet-stream', content_base64: btoa(bin) },
        { onSuccess: () => toast(t('supportcentre.attached')), onError: () => toast(t('supportcentre.attach_failed')) });
    });
  };
  const s = (admin.data?.settings ?? {}) as Record<string, unknown>;
  const sv = (k: string, dflt: unknown) => (draft && k in draft ? draft[k] : (s[`support.${k}`] ?? dflt));
  const setSv = (k: string, v: unknown) => setDraft({ ...(draft ?? {}), [k]: v });

  const settingsPayload = (reason: string) => ({
            company_name: String(sv('company_name', '')), company_email: String(sv('company_email', '')),
            company_phone: String(sv('company_phone', '')), company_whatsapp: String(sv('company_whatsapp', '')),
            working_hours: String(sv('working_hours', '')), portal_url: String(sv('portal_url', '')),
            emergency_note: String(sv('emergency_note', '')), ticketing_enabled: Boolean(sv('ticketing_enabled', false)),
            delivery_mode: String(sv('delivery_mode', 'email')), webhook_url: String(sv('webhook_url', '')),
            ...(draft?.webhook_secret ? { webhook_secret: String(draft.webhook_secret) } : {}),
            allowed_roles_to_open_ticket: sv('allowed_roles_to_open_ticket', []),
            include_diagnostics_default: Boolean(sv('include_diagnostics_default', false)),
            max_attachment_mb: Number(sv('max_attachment_mb', 10)),
            redact_extra_patterns: sv('redact_extra_patterns', []),
            break_glass_enabled: Boolean(sv('break_glass_enabled', false)),
            break_glass_max_ttl_hours: Number(sv('break_glass_max_ttl_hours', 24)),
            break_glass_require_ticket_ref: Boolean(sv('break_glass_require_ticket_ref', true)),
            break_glass_allowed_rights: String(sv('break_glass_allowed_rights', '')).split(',').map((x) => x.trim()).filter(Boolean),
            reason,
          });

  return (
    <section className="card space-y-5 p-4" data-testid="page-support-centre">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><LifeBuoy size={16} aria-hidden />{t('supportcentre.title')}</h2>
        <p className="text-sm text-mute">{t('supportcentre.note')}</p>
      </div>

      <div className="space-y-1 text-sm" data-testid="support-contact">
        {c.company_name && <p className="font-semibold">{c.company_name}</p>}
        {c.company_email && <p>{t('supportcentre.email')}: <a className="underline" href={`mailto:${c.company_email}`}>{c.company_email}</a></p>}
        {c.company_phone && <p>{t('supportcentre.phone')}: <span dir="ltr">{c.company_phone}</span></p>}
        {c.company_whatsapp && <p>{t('supportcentre.whatsapp')}: <span dir="ltr">{c.company_whatsapp}</span></p>}
        {c.working_hours && <p>{t('supportcentre.hours')}: {c.working_hours}</p>}
        {c.portal_url && <p><a className="underline" href={c.portal_url} target="_blank" rel="noreferrer">{t('supportcentre.portal')}</a></p>}
        {c.emergency_note && <p className="font-semibold" data-testid="support-emergency">{c.emergency_note}</p>}
        {!c.company_name && !c.company_email && <p className="text-mute">{t('supportcentre.no_contact')}</p>}
      </div>

      {!c.ticketing_enabled && <p className="text-sm text-mute" data-testid="support-ticketing-off">{t('supportcentre.ticketing_off')}</p>}
      {c.ticketing_enabled && !c.can_open_ticket && <p className="text-sm text-mute" data-testid="support-cannot-open">{t('supportcentre.cannot_open')}</p>}
      {c.ticketing_enabled && c.can_open_ticket && (
        <form className="space-y-3 text-sm" data-testid="support-ticket-form" onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ ...form, diagnostics: diagnostics() }, {
            onSuccess: (tk) => { toast(t('supportcentre.created', { ref: tk.ref })); setForm({ ...form, title: '', body: '' }); },
          });
        }}>
          <h3 className="font-semibold">{t('supportcentre.new_ticket')}</h3>
          <label className="block">{t('supportcentre.ticket_title')}
            <input className="input mt-1 w-full" data-testid="ticket-title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <div className="flex flex-wrap gap-3">
            <label>{t('supportcentre.category')}
              <select className="input ms-2" data-testid="ticket-category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((x) => <option key={x} value={x}>{t(`supportcentre.cat_${x}`)}</option>)}
              </select>
            </label>
            <label>{t('supportcentre.priority')}
              <select className="input ms-2" data-testid="ticket-priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {PRIORITIES.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
          </div>
          <label className="block">{t('supportcentre.ticket_body')}
            <textarea className="input mt-1 w-full" rows={5} data-testid="ticket-body" required value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" data-testid="ticket-diagnostics" checked={form.include_diagnostics} onChange={(e) => setForm({ ...form, include_diagnostics: e.target.checked })} />
            {t('supportcentre.include_diagnostics')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="ticket-preview-diagnostics" disabled={!form.include_diagnostics}
              onClick={() => preview.mutate({ diagnostics: diagnostics() }, { onSuccess: (r) => setDiagPreview(JSON.stringify(r.diagnostics, null, 2)) })}>
              {t('supportcentre.preview_diagnostics')}
            </button>
            <button type="submit" className="btn btn-accent" data-testid="ticket-create" disabled={create.isPending}>{t('supportcentre.create')}</button>
          </div>
          {err(create) && <p className="text-sm" role="alert">{err(create)}</p>}
          {diagPreview && <pre className="overflow-auto rounded bg-card2 p-2 text-xs" data-testid="ticket-diagnostics-preview" dir="ltr">{diagPreview}</pre>}
        </form>
      )}

      <div className="space-y-2 border-t border-line pt-4 text-sm">
        <h3 className="font-semibold">{t('supportcentre.tickets')}</h3>
        {tickets.data && tickets.data.length === 0 && <p className="text-mute" data-testid="support-tickets-none">{t('supportcentre.tickets_none')}</p>}
        <ul className="space-y-3" data-testid="support-tickets">
          {(tickets.data ?? []).map((tk) => (
            <li key={tk.id} className="space-y-1 rounded border border-line p-3" data-testid={`ticket-${tk.ref}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold" dir="ltr">{tk.ref}</span>
                <span className="chip">{tk.priority}</span>
                <span className="chip">{t(`supportcentre.state_${tk.state}`)}</span>
                <span>{tk.title}</span>
                <span className="text-mute">{fmtDateTime(tk.created_at, ar ? 'ar' : 'en')}</span>
              </div>
              {tk.deliveries.length > 0 && (
                <p className="text-xs text-mute">{tk.deliveries.map((d) => `${d.channel}: ${d.state} (${d.attempts})${d.last_error ? ` — ${d.last_error}` : ''}`).join(' · ')}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {tk.state === 'draft' && (
                  <>
                    <label className="btn cursor-pointer">{t('supportcentre.attach')}
                      <input type="file" className="hidden" data-testid={`ticket-attach-${tk.ref}`}
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(tk, f); }} />
                    </label>
                    <button type="button" className="btn btn-accent" data-testid={`ticket-send-${tk.ref}`} onClick={() => setPending({ kind: 'send', ticket: tk })}>{t('supportcentre.send')}</button>
                  </>
                )}
                {tk.state !== 'draft' && tk.deliveries.some((d) => d.state === 'dlq' || d.state === 'failed') && (
                  <button type="button" className="btn" data-testid={`ticket-retry-${tk.ref}`} onClick={() => setPending({ kind: 'send', ticket: tk })}>{t('supportcentre.retry_delivery')}</button>
                )}
                {(NEXT[tk.state] ?? []).map((to) => (
                  <button key={to} type="button" className="btn" data-testid={`ticket-to-${to}-${tk.ref}`}
                    onClick={() => setPending({ kind: 'transition', ticket: tk, to })}>{t(`supportcentre.to_${to}`)}</button>
                ))}
                <a className="btn" data-testid={`ticket-file-${tk.ref}`} href={`/api/v1/support-centre/tickets/${tk.id}/file`}>{t('supportcentre.download_file')}</a>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {c.is_system_admin && admin.data && (
        <div className="space-y-3 border-t border-line pt-4 text-sm" data-testid="support-admin-settings">
          <h3 className="font-semibold">{t('supportcentre.settings_title')}</h3>
          {(['company_name', 'company_email', 'company_phone', 'company_whatsapp', 'working_hours', 'portal_url', 'emergency_note', 'webhook_url'] as const).map((k) => (
            <label key={k} className="block">{t(`supportcentre.set_${k}`)}
              <input className="input ms-2 w-96 max-w-full" data-testid={`support-set-${k}`} value={String(sv(k, ''))} onChange={(e) => setSv(k, e.target.value)} />
            </label>
          ))}
          <label className="block">{t('supportcentre.set_webhook_secret')}
            <input type="password" className="input ms-2 w-96 max-w-full" data-testid="support-set-webhook-secret" autoComplete="new-password"
              placeholder={admin.data.webhook_secret_set ? t('supportcentre.secret_set') : ''} onChange={(e) => setSv('webhook_secret', e.target.value)} />
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="support-set-ticketing" checked={Boolean(sv('ticketing_enabled', false))} onChange={(e) => setSv('ticketing_enabled', e.target.checked)} />{t('supportcentre.set_ticketing_enabled')}</label>
          <label className="block">{t('supportcentre.set_delivery_mode')}
            <select className="input ms-2" data-testid="support-set-delivery" value={String(sv('delivery_mode', 'email'))} onChange={(e) => setSv('delivery_mode', e.target.value)}>
              {['email', 'webhook', 'airgapped_file', 'multi'].map((x) => <option key={x} value={x}>{t(`supportcentre.delivery_${x}`)}</option>)}
            </select>
          </label>
          <label className="block">{t('supportcentre.set_allowed_roles')}
            <input className="input ms-2 w-96 max-w-full" data-testid="support-set-roles" dir="ltr"
              value={(sv('allowed_roles_to_open_ticket', []) as string[]).join(',')}
              onChange={(e) => setSv('allowed_roles_to_open_ticket', e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="support-set-diagnostics" checked={Boolean(sv('include_diagnostics_default', false))} onChange={(e) => setSv('include_diagnostics_default', e.target.checked)} />{t('supportcentre.set_include_diagnostics')}</label>
          <label className="block">{t('supportcentre.set_max_attachment')}
            <input type="number" min={1} max={100} className="input ms-2 w-24" data-testid="support-set-max-attachment" value={Number(sv('max_attachment_mb', 10))} onChange={(e) => setSv('max_attachment_mb', Number(e.target.value))} />
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="support-set-break-glass" checked={Boolean(sv('break_glass_enabled', false))} onChange={(e) => setSv('break_glass_enabled', e.target.checked)} />{t('supportcentre.set_break_glass_enabled')}</label>
          <label className="block">{t('supportcentre.set_break_glass_ttl')}
            <input type="number" min={1} max={168} className="input ms-2 w-24" data-testid="support-set-break-glass-ttl" value={Number(sv('break_glass_max_ttl_hours', 24))} onChange={(e) => setSv('break_glass_max_ttl_hours', Number(e.target.value))} />
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="support-set-break-glass-ref" checked={Boolean(sv('break_glass_require_ticket_ref', true))} onChange={(e) => setSv('break_glass_require_ticket_ref', e.target.checked)} />{t('supportcentre.set_break_glass_ref')}</label>
          <label className="block">{t('supportcentre.set_break_glass_rights')}
            <input className="input ms-2 w-96 max-w-full" data-testid="support-set-break-glass-rights" dir="ltr" placeholder="templates.edit, sites.view"
              value={Array.isArray(sv('break_glass_allowed_rights', [])) ? (sv('break_glass_allowed_rights', []) as string[]).join(', ') : String(sv('break_glass_allowed_rights', ''))}
              onChange={(e) => setSv('break_glass_allowed_rights', e.target.value)} />
          </label>
          <button type="button" className="btn btn-accent" data-testid="support-settings-save" disabled={!draft} onClick={() => setPending({ kind: 'save' })}>{t('supportcentre.save_settings')}</button>
        </div>
      )}

      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(settingsPayload(reason) as never, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {pending?.kind === 'send' && pending.ticket && (
        <FormDialog open onClose={() => setPending(null)} testid="support-dialog" title={t('supportcentre.send')} busy={send.isPending} error={err(send)}
          onSubmit={(reason) => send.mutate({ id: pending.ticket!.id, reason }, {
            onSuccess: (r) => { toast(t(r.file_fallback ? 'supportcentre.sent_with_fallback' : 'supportcentre.sent')); setPending(null); },
          })}>
          <p className="text-sm text-mute">{t('supportcentre.confirm_send', { ref: pending.ticket.ref })}</p>
        </FormDialog>
      )}
      {pending?.kind === 'transition' && pending.ticket && pending.to && (
        <FormDialog open onClose={() => setPending(null)} testid="support-dialog" title={t(`supportcentre.to_${pending.to}`)} busy={transition.isPending} error={err(transition)}
          onSubmit={(reason) => transition.mutate({ id: pending.ticket!.id, to: pending.to!, reason }, { onSuccess: () => { toast(t('settings.audited')); setPending(null); } })}>
          <p className="text-sm text-mute">{t('supportcentre.confirm_transition', { ref: pending.ticket.ref })}</p>
        </FormDialog>
      )}
      {pending?.kind === 'save' && (
        <FormDialog open onClose={() => setPending(null)} testid="support-dialog" title={t('supportcentre.settings_title')} busy={save.isPending} error={err(save)}
          onSubmit={(reason) => save.mutate(settingsPayload(reason) as never, { onSuccess: () => { toast(t('settings.audited')); setPending(null); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('supportcentre.confirm_save')}</p>
        </FormDialog>
      )}
    </section>
  );
}
