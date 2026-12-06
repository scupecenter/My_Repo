import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { TriangleAlert } from 'lucide-react';
import { reportClientError } from '@/lib/errorReporting';

/**
 * App-level error boundary. An uncaught render error used to blank the whole app with no trace; now the user gets a
 * recovery card (reload, or back to the portal) and the error is reported through POST /client-errors, so it shows in
 * the logs screens. No new permission: the door is open to any signed-in session and rate limited.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error) {
    reportClientError({ message: error.message, stack: error.stack ?? undefined });
  }

  override render() {
    return this.state.error ? <ErrorFallback error={this.state.error} onReset={() => this.setState({ error: null })} /> : this.props.children;
  }
}

function ErrorFallback({ error, onReset }: { error: Error; onReset: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-screen items-center justify-center p-4" data-testid="error-boundary">
      <div className="card max-w-md space-y-3 p-6 text-center">
        <TriangleAlert size={32} className="mx-auto text-warn" aria-hidden />
        <h1 className="text-lg font-bold">{t('crash.title')}</h1>
        <p className="text-sm text-mute">{t('crash.note')}</p>
        <p className="break-words rounded bg-surface-2 px-2 py-1 text-xs text-mute" data-testid="error-boundary-message">{error.message}</p>
        <div className="flex justify-center gap-2 pt-1">
          <button type="button" className="btn" onClick={() => window.location.reload()} data-testid="error-boundary-reload">{t('crash.reload')}</button>
          <Link to="/portal" className="btn" onClick={onReset} data-testid="error-boundary-home">{t('crash.home')}</Link>
        </div>
      </div>
    </div>
  );
}
