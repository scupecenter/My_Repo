import { Lock, SearchX, Inbox, CircleAlert, PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useState, type ReactNode } from 'react';
import { api, ApiError } from '@/api/client';
import { useLoadingPolish } from '@/lib/loadingPolish';
import { errText } from './FormDialog';

const box = 'flex flex-col items-center gap-2 p-8 text-center text-mute';

export type SkeletonVariant = 'list' | 'table' | 'text' | 'chart';
/** The kind of chart a `chart` skeleton stands in for: bars of rising height (default), a line with points, or a ring. */
export type ChartSkeletonKind = 'bar' | 'line' | 'pie';

/**
 * Shared page/list states (plan 2.14): loading, empty, no results, no permission, error with retry.
 * 0.15.1940 (LP): the loading skeleton has four shapes - `list` (the bars it always drew, default), `table` (a header
 * row and grid rows), `text` (lines of mixed widths) and `chart` (a row of bars of mixed heights on a baseline, the shape
 * of the chart that is coming) - and the shimmer sweep follows the loading polish level of
 * Settings > Screens > Interface (level subtle, or the switch off: static blocks; reduced motion kills the sweep by CSS).
 */
export function LoadingSkeleton({ rows = 5, variant = 'list', testid = 'state-loading', chartKind = 'bar' }: { rows?: number; variant?: SkeletonVariant; testid?: string; chartKind?: ChartSkeletonKind }) {
  const { t } = useTranslation();
  const { shimmer } = useLoadingPolish();
  const block = `motion-safe rounded-md bg-card2${shimmer ? ' motion-shimmer' : ''}`;
  return (
    <div role="status" aria-busy="true" aria-label={t('common.loading')} data-testid={testid} data-variant={variant} data-chart-kind={variant === 'chart' ? chartKind : undefined} className={variant === 'chart' ? 'h-full w-full p-4' : 'space-y-2 p-4'}>
      {variant === 'chart' && chartKind === 'bar' && (
        <div className="flex h-full min-h-24 items-end gap-2">
          {[46, 72, 58, 84, 64, 92, 76].map((h, i) => <div key={i} className={`${block} min-h-3 flex-1`} style={{ height: `${h}%` }} />)}
        </div>
      )}
      {variant === 'chart' && chartKind === 'line' && (
        <div className="relative h-full min-h-24 w-full" dir="ltr" data-testid={`${testid}-line`}>
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
            <polyline points="0,30 18,22 36,26 54,12 72,18 100,6" fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" className={`stroke-current text-card2${shimmer ? ' motion-shimmer' : ''}`} />
            {[[0, 30], [18, 22], [36, 26], [54, 12], [72, 18], [100, 6]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.6" className={`fill-current text-card2${shimmer ? ' motion-shimmer' : ''}`} />)}
          </svg>
        </div>
      )}
      {variant === 'chart' && chartKind === 'pie' && (
        <div className="flex h-full min-h-24 items-center justify-center">
          <div className={`${block} aspect-square h-full max-h-full rounded-full border-[14px] border-card2 bg-transparent`} data-testid={`${testid}-ring`} />
        </div>
      )}
      {variant === 'text' &&
        Array.from({ length: rows }, (_, i) => (
          <div key={i} className={`${block} h-4`} style={{ width: `${[92, 100, 78, 88, 60][i % 5]}%` }} />
        ))}
      {variant === 'list' && Array.from({ length: rows }, (_, i) => <div key={i} className={`${block} h-8`} />)}
      {variant === 'table' && (
        <div className="space-y-2">
          <div className={`${block} h-6 w-full`} />
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="grid grid-cols-4 gap-2">
              {Array.from({ length: 4 }, (_, c) => <div key={c} className={`${block} h-7`} />)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmptyState({ title, hint, action, testid = 'state-empty' }: { title: string; hint?: string; action?: ReactNode; testid?: string }) {
  return <div data-testid={testid} className={box}><Inbox size={20} strokeWidth={1.75} aria-hidden /><p className="font-semibold text-ink">{title}</p>{hint && <p className="text-sm">{hint}</p>}{action}</div>;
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

export function ErrorState({ onRetry, message, testid = 'state-error' }: { onRetry?: () => void; message?: string; testid?: string }) {
  const { t } = useTranslation();
  return (
    <div role="alert" data-testid={testid} className={box}>
      <CircleAlert size={20} strokeWidth={1.75} aria-hidden className="text-lateInk" /><p className="font-semibold text-lateInk">{message ?? t('errors.generic')}</p>
      {onRetry && <button className="btn" data-testid={`${testid}-retry`} onClick={onRetry}>{t('states.retry')}</button>}
    </div>
  );
}

/** 501 `not_available` (a route no controller serves yet, mocks/realApi.ts NOT_AVAILABLE): said plainly, nothing was read or saved. */
export function NotAvailable({ testid = 'state-not-available' }: { testid?: string }) {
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
export function QueryFallback({ queries, testid = 'state-loading', variant = 'list', rows = 3 }: { queries: QueryLike[]; testid?: string; variant?: SkeletonVariant; rows?: number }) {
  const { t } = useTranslation();
  const { skeleton: enabled } = useLoadingPolish();
  const failed = queries.find((q) => q.isError);
  if (failed) return <QueryError error={failed.error} onRetry={() => { for (const q of queries) if (q.isError) void q.refetch(); }} testid={`${testid}-error`} />;
  // 0.15.1940 (LP): with the loading polish on, a short skeleton in the shape of the content (list, table, text) stands in for the plain "Loading..." line.
  if (enabled) return <LoadingSkeleton rows={rows} variant={variant} testid={testid} />;
  return <p role="status" aria-busy="true" className="text-mute" data-testid={testid}>{t('common.loading')}</p>;
}
