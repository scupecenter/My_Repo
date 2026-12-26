import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SupportReportButton } from './SupportReportButton';

/**
 * Top-level error boundary (folded from #4418 ReportProblem): a render crash
 * anywhere in the app lands on this screen with the same report-to-support
 * button as the top bar and the error states, instead of a blank page. It
 * never shows a stack, an error message or a secret; the ticket carries the
 * page path only, and diagnostics stay secret-redacted server-side.
 */
function AppErrorFallback() {
  const { t } = useTranslation();
  return (
    <main className="grid min-h-screen place-items-center p-6" data-testid="app-error">
      <div className="card max-w-lg space-y-3 p-6">
        <h1 className="font-bold">{t('supportcentre.error_title')}</h1>
        <p className="text-sm text-mute">{t('supportcentre.error_note')}</p>
        <div className="flex flex-wrap gap-2">
          <SupportReportButton testid="app-error-report" />
          <button type="button" className="btn" data-testid="app-error-reload" onClick={() => window.location.reload()}>
            {t('supportcentre.error_reload')}
          </button>
        </div>
      </div>
    </main>
  );
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <AppErrorFallback />;
  }
}
