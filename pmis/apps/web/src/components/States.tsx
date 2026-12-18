import { Lock, SearchX, Inbox, CircleAlert, PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Component, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/api/client';
import { errText } from './FormDialog';
import { perfSettings } from '@/lib/perf';

const box = 'flex flex-col items-center gap-2 p-8 text-center text-mute';

/** Shared page/list states (plan 2.14): loading, empty, no results, no permission, error with retry. */
/** `height` (px) reserves the loaded height of the section it stands for, so the page does not shift when data arrives. */
type SkeletonVariant = 'list' | 'table' | 'cards';

/**
 * Fixed-size loading shape: every block has the height of the content it stands for, so the page does
 * not shift when data arrives. Announced once (role=status, aria-busy); the blocks themselves are hidden.
 */
export function LoadingSkeleton({ rows, variant = 'list', testid = 'state-loading', height }: { rows?: number; variant?: SkeletonVariant; testid?: string; height?: number }) {
  const { t } = useTranslation();
  const count = rows ?? perfSettings().skeletonRows;
  const block = 'motion-shimmer rounded-md bg-card2';
  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={t('common.loading')} data-testid={testid} data-variant={variant}
      style={height ? { minHeight: height } : undefined} className="space-y-2 p-4">
      <span className="sr-only">{t('common.loading')}</span>
      {variant === 'cards' && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-hidden>
          {Array.from({ length: perfSettings().skeletonCards }, (_, i) => <div key={i} style={{ height: perfSettings().skeletonCardHeightPx }} className={block} />)}
        </div>
      )}
      {variant === 'table' && <div className={`h-10 ${block}`} aria-hidden />}
      {Array.from({ length: count }, (_, i) => <div key={i} aria-hidden style={{ height: perfSettings().skeletonRowHeightPx }} className={block} />)}
    </div>
  );
}

/** The main-screen skeleton: header, key-number cards and list rows at their final sizes (route and gate fallback). */
export function ScreenSkeleton({ testid = 'screen-loading' }: { testid?: string }) {
  const { t } = useTranslation();
  const block = 'motion-shimmer rounded-md bg-card2';
  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={t('common.loading')} data-testid={testid} className="space-y-4 p-4" style={{ minHeight: 480 }}>
      <span className="sr-only">{t('common.loading')}</span>
      <div className="space-y-2" aria-hidden>
        <div className={`h-8 w-56 max-w-full ${block}`} />
        <div className={`h-4 w-96 max-w-full ${block}`} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-hidden>
        {Array.from({ length: perfSettings().skeletonCards }, (_, i) => <div key={i} style={{ height: perfSettings().skeletonCardHeightPx }} className={block} />)}
      </div>
      <div className="space-y-2" aria-hidden>
        {Array.from({ length: perfSettings().skeletonRows }, (_, i) => <div key={i} style={{ height: perfSettings().skeletonRowHeightPx }} className={block} />)}
      </div>
    </div>
  );
}

/**
 * Safe fallback for a lazy route chunk that fails to load (slow network, or a deploy replaced the
 * chunk while the page was open): the fixed-size error state with a retry that reloads the page,
 * never a blank screen. React caches a failed lazy import, so a plain re-render cannot recover it.
 */
export class RouteErrorBoundary extends Component<{ children: ReactNode; testid?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <ErrorState testid={this.props.testid ?? 'route-error'} height={480} onRetry={() => window.location.reload()} />;
  }
}

export function EmptyState({ title, hint, action, testid = 'state-empty', height }: { title: string; hint?: string; action?: ReactNode; testid?: string; height?: number }) {
  return <div role="status" data-testid={testid} style={height ? { minHeight: height } : undefined} className={box}><Inbox size={20} strokeWidth={1.75} aria-hidden /><p className="font-semibold text-ink">{title}</p>{hint && <p className="text-sm">{hint}</p>}{action}</div>;
}

export function NoResults({ onClear, testid = 'state-no-results' }: { onClear: () => void; testid?: string }) {
  const { t } = useTranslation();
  return (
    <div data-testid={testid} className={box}>
      <SearchX size={20} strokeWidth={1.75} aria-hidden /><p className="font-semibold text-ink">{t('states.no_results')}</p>
      <button className="btn" data-testid={`${testid}-clear`} onClick={onClear}>{t('states.clear_filters')}</button>
    </div>
  );
}

/**
 * The locked-area state. N-045 (option B): "Request access" writes a request record (POST /access-requests) and tells the System Admins in-app, one open
 * request per person and page. It grants nothing: an administrator decides in Profiles and the grant goes through the profile editor path.
 */
export function NoPermission({ testid = 'state-no-permission' }: { testid?: string }) {
  const { t } = useTranslation();
  const [st, setSt] = useState<'idle' | 'busy' | 'sent' | 'wait' | 'fail'>('idle');
  const ask = () => {
    setSt('busy');
    const where = typeof window === 'undefined' ? '' : window.location.pathname.slice(0, 200);
    api.post('/access-requests', { body: { area: where || '/' } })
      .then(() => setSt('sent'))
      .catch((e: unknown) => setSt(e instanceof ApiError && e.code === 'rate_limited' ? 'wait' : 'fail'));
  };
  return (
    <div role="alert" data-testid={testid} className={box}>
      <Lock size={20} strokeWidth={1.75} aria-hidden /><p className="font-semibold text-ink">{t('states.no_permission')}</p><p className="text-sm">{t('states.no_permission_hint')}</p>
      {st === 'sent' ? <p className="text-sm" role="status" data-testid={`${testid}-sent`}>{t('states.request_sent')}</p> : (
        <button type="button" className="btn" disabled={st === 'busy'} data-testid={`${testid}-request`} onClick={ask}>{t('states.request_access')}</button>
      )}
      {st === 'wait' && <p className="text-sm" data-testid={`${testid}-wait`}>{t('states.request_wait')}</p>}
      {st === 'fail' && <p className="text-sm" data-testid={`${testid}-fail`}>{t('states.request_failed')}</p>}
    </div>
  );
}

export function ErrorState({ onRetry, message, testid = 'state-error', height }: { onRetry?: () => void; message?: string; testid?: string; height?: number }) {
  const { t } = useTranslation();
  return (
    <div role="alert" data-testid={testid} style={height ? { minHeight: height } : undefined} className={box}>
      <CircleAlert size={20} strokeWidth={1.75} aria-hidden className="text-lateInk" /><p className="font-semibold text-lateInk">{message ?? t('errors.generic')}</p>
      {onRetry && <button className="btn" data-testid={`${testid}-retry`} onClick={onRetry}>{t('states.retry')}</button>}
    </div>
  );
}

/** 501 `not_available` (a route no controller serves yet, mocks/realApi.ts NOT_AVAILABLE): said plainly, nothing was read or saved. */
function NotAvailable({ testid = 'state-not-available' }: { testid?: string }) {
  const { t } = useTranslation();
  return <div role="alert" data-testid={testid} className={box}><PlugZap size={20} strokeWidth={1.75} aria-hidden /><p className="font-semibold text-ink">{t('states.not_available')}</p><p className="text-sm">{t('states.not_available_hint')}</p></div>;
}

/** The standard state of a failed read: no permission (403), not available (501), or the error with a retry. Never a spinner. */
export function QueryError({ error, onRetry, testid = 'state-error' }: { error: unknown; onRetry?: () => void; testid?: string }) {
  const { t } = useTranslation();
  if (error instanceof ApiError && error.status === 403) return <NoPermission testid={`${testid}-forbidden`} />;
  if (error instanceof ApiError && (error.status === 501 || error.code === 'not_available')) return <NotAvailable testid={`${testid}-not-available`} />;
  return <ErrorState onRetry={onRetry} message={error instanceof ApiError ? errText(error, t) : t('states.load_failed')} testid={testid} />;
}

/** The part of a react-query result the fallback reads. */
export interface QueryLike { data?: unknown; isError: boolean; error: unknown; refetch: () => unknown }

/**
 * W4 of the 2026-11-23 plan: what a screen shows while one of its reads has no data yet. A failed read shows QueryError (403, 501, other); otherwise "Loading...".
 * Before, screens returned "Loading..." whenever data was missing, so a 403 or a 501 left them on "Loading..." for ever.
 */
export function QueryFallback({ queries, testid = 'state-loading', variant, height }: { queries: QueryLike[]; testid?: string; variant?: SkeletonVariant; height?: number }) {
  const failed = queries.find((q) => q.isError);
  if (failed) return <QueryError error={failed.error} onRetry={() => { for (const q of queries) if (q.isError) void q.refetch(); }} testid={`${testid}-error`} />;
  return <LoadingSkeleton rows={3} variant={variant} height={height} testid={testid} />;
}

/**
 * The one loading / error / empty / content gate for a fetching page or section
 * (TEST2-23). While any read has no data yet it shows the loading skeleton, a
 * failed read shows the error with retry, an empty result shows the empty
 * state, and only then the content — so no fetching screen can silently show
 * a blank area or mistake loading/error for "nothing here".
 */
export function QueryStates({ queries, isEmpty, emptyTitle, emptyHint, emptyAction, testid = 'page-states', variant, children }: {
  queries: QueryLike[];
  isEmpty: boolean;
  emptyTitle: string;
  emptyHint?: string;
  emptyAction?: ReactNode;
  testid?: string;
  variant?: SkeletonVariant;
  children: ReactNode;
}) {
  const failed = queries.find((q) => q.isError);
  if (failed) return <QueryError error={failed.error} onRetry={() => { for (const q of queries) if (q.isError) void q.refetch(); }} testid={`${testid}-error`} />;
  if (queries.some((q) => q.data === undefined)) return <LoadingSkeleton rows={3} variant={variant} testid={`${testid}-loading`} />;
  if (isEmpty) return <EmptyState title={emptyTitle} hint={emptyHint} action={emptyAction} testid={`${testid}-empty`} />;
  return <>{children}</>;
}
