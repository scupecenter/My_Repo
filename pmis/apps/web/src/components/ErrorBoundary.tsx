import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';

class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/** Whole-UI error boundary (OWASP v2 L14): a render crash shows a reload screen instead of a blank page.
 *  Keyed by route, so navigating away from the crashed screen clears the failure. */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const fallback = (
    <main className="mx-auto max-w-xl p-6" role="alert" data-testid="error-boundary">
      <p className="mb-4 text-sm">{t('common.error')}</p>
      <button type="button" className="btn" onClick={() => window.location.reload()}>{t('common.reload')}</button>
    </main>
  );
  return <Boundary key={pathname} fallback={fallback}>{children}</Boundary>;
}
