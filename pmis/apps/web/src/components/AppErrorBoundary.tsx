import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { newClientErrorId, rememberClientError } from '@/lib/clientError';
import { ReportProblemButton } from './ReportProblem';

/** A screen that threw while drawing. Shows what happened, an error id, and (when support tickets are ON) a report that is already filled in. */
function ErrorScreen({ id, message }: { id: string; message: string }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-6" data-testid="app-error">
      <h1 className="text-xl font-bold">{t('support.crash_title')}</h1>
      <p className="text-sm text-mute">{t('support.crash_note')}</p>
      <p className="mono text-sm" dir="ltr" data-testid="app-error-id">{t('support.error_id', { id })}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent min-h-11" data-testid="app-error-reload" onClick={() => window.location.reload()}>{t('support.reload')}</button>
        <ReportProblemButton label testId="app-error-report" prefill={{ category: 'bug', clientErrorId: id, text: t('support.crash_prefill', { id, message: message.slice(0, 200) }) }} />
      </div>
    </div>
  );
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: { id: string; message: string } | null }> {
  state: { error: { id: string; message: string } | null } = { error: null };
  static getDerivedStateFromError(e: unknown): { error: { id: string; message: string } } {
    return { error: { id: newClientErrorId(), message: e instanceof Error ? e.message : String(e) } };
  }
  componentDidCatch(e: unknown, info: ErrorInfo): void {
    const s = this.state.error;
    rememberClientError(e instanceof Error ? e.message : String(e), s?.id);
    // Loud on purpose: the id on the screen is the id in this line.
    console.error(`[client-error ${s?.id ?? ''}]`, e, info.componentStack);
  }
  render(): ReactNode {
    return this.state.error ? <ErrorScreen id={this.state.error.id} message={this.state.error.message} /> : this.props.children;
  }
}
