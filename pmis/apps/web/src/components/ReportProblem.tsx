import { LifeBuoy } from 'lucide-react';
import { Component, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useCreateTicket, useDiagnosticsPreview, useSupportCenter, useTicketTransition } from '@/api/supportCenter';
import { useToast } from '@/components/Toast';

/**
 * Report-a-problem (999684): the top-bar button and the error-screen button
 * open the same dialog; it creates a draft ticket (with a redacted
 * diagnostics bundle previewed first when diagnostics are on) and sends it.
 */
export function ReportProblemButton({ clientError }: { clientError?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const center = useSupportCenter();
  const create = useCreateTicket(), transition = useTicketTransition(), preview = useDiagnosticsPreview();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(clientError ? t('supportcenter.error_title') : '');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('P3');
  const [bundle, setBundle] = useState<Record<string, unknown> | null>(null);
  if (center.data && !center.data.ticketing.enabled && !clientError) return null;

  const submit = async () => {
    const ticket = await create.mutateAsync({
      title: title.trim(), body: body.trim(), category: 'bug', priority,
      context: { page: window.location.pathname, client_error: clientError ?? null },
      diagnostics: bundle ?? undefined,
    });
    await transition.mutateAsync({ id: ticket.id, to: 'sent' });
    toast(ticket.ref);
    setOpen(false); setTitle(''); setBody(''); setBundle(null);
  };

  return (
    <>
      <button className="btn" data-testid="topbar-report-problem" aria-label={t('supportcenter.report')}
        title={t('supportcenter.report')} onClick={() => setOpen(true)}>
        <LifeBuoy size={16} aria-hidden /><span className="hidden lg:inline">{t('supportcenter.report')}</span>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" data-testid="report-problem-dialog">
          <div className="card w-full max-w-lg space-y-3 p-4">
            <h2 className="font-bold">{t('supportcenter.report')}</h2>
            {center.data?.emergency_note && <p className="text-sm font-semibold">{center.data.emergency_note}</p>}
            <label className="block text-sm">{t('supportcenter.ticket_title')}
              <input className="input mt-1 w-full" data-testid="report-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="block text-sm">{t('supportcenter.ticket_body')}
              <textarea className="input mt-1 w-full" data-testid="report-body" rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            <label className="block text-sm">{t('supportcenter.priority')}
              <select className="input ms-2" data-testid="report-priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
                {['P1', 'P2', 'P3', 'P4'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            {center.data?.diagnostics.enabled && (
              <button className="btn" data-testid="report-diagnostics"
                onClick={() => preview.mutate({ context: { page: window.location.pathname }, client_error: clientError },
                  { onSuccess: (r) => setBundle(r.bundle) })}>
                {t('supportcenter.diagnostics_preview')}
              </button>
            )}
            {bundle && (
              <pre className="max-h-48 overflow-auto rounded bg-surface p-2 text-xs" data-testid="report-bundle" dir="ltr">
                {JSON.stringify(bundle, null, 2)}
              </pre>
            )}
            <div className="flex gap-2">
              <button className="btn btn-accent" data-testid="report-send"
                disabled={title.trim().length < 3 || body.trim().length < 3 || create.isPending}
                onClick={() => { void submit(); }}>
                {t('supportcenter.send')}
              </button>
              <button className="btn" data-testid="report-cancel" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Error screen with the same report button; never shows a stack or a secret. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="grid min-h-screen place-items-center p-6" data-testid="app-error">
        <div className="card max-w-lg space-y-3 p-6">
          <h1 className="font-bold">Something went wrong</h1>
          <p className="text-sm text-mute">The screen could not be shown. Report the problem and support receives the page and a redacted diagnostics bundle only.</p>
          <ReportProblemButton clientError={String(this.state.error.message).slice(0, 500)} />
          <button className="btn" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </main>
    );
  }
}
