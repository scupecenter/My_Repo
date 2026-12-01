import { Lock, SearchX, Inbox, CircleAlert, PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useState, type ReactNode } from 'react';
import { api, ApiError } from '@/api/client';
import { errText } from './FormDialog';

const box = 'flex flex-col items-center gap-2 p-8 text-center text-mute';

/** Shared page/list states (plan 2.14): loading, empty, no results, no permission, error with retry. */
export function LoadingSkeleton({ rows = 5, testid = 'state-loading', shape = 'rows' }: { rows?: number; testid?: string; shape?: 'rows' | 'table' | 'cards' | 'form' }) {
  const { t } = useTranslation();
  // MO-2: content-shaped skeletons: a table (header and rows with cells), a card grid, a form (label and field pairs), or plain rows
  const bar = 'motion-shimmer rounded-md bg-card2';
  return (
    <div role="status" aria-busy="true" aria-label={t('common.loading')} data-testid={testid} data-shape={shape} className="space-y-2 p-4">
      {shape === 'table' && (<>
        <div className={`h-6 ${bar}`} />
        {Array.from({ length: rows }, (_, i) => <div key={i} className="grid grid-cols-4 gap-2">{[0, 1, 2, 3].map((c) => <div key={c} className={`h-6 ${bar}`} style={{ width: `${c === 0 ? 85 : 55 + ((i + c) % 3) * 15}%` }} />)}</div>)}
      </>)}
      {shape === 'cards' && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: Math.max(rows, 3) }, (_, i) => <div key={i} className={`h-24 ${bar}`} />)}</div>}
      {shape === 'form' && Array.from({ length: rows }, (_, i) => <div key={i} className="space-y-1"><div className={`h-3 w-24 ${bar}`} /><div className={`h-9 ${bar}`} /></div>)}
      {shape === 'rows' && Array.from({ length: rows }, (_, i) => <div key={i} className={`h-8 ${bar}`} />)}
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
export function QueryFallback({ queries, testid = 'state-loading' }: { queries: QueryLike[]; testid?: string }) {
  const { t } = useTranslation();
  const failed = queries.find((q) => q.isError);
  if (failed) return <QueryError error={failed.error} onRetry={() => { for (const q of queries) if (q.isError) void q.refetch(); }} testid={`${testid}-error`} />;
  return <p role="status" aria-busy="true" className="text-mute" data-testid={testid}>{t('common.loading')}</p>;
}
