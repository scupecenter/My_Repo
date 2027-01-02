import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  connectAnalytics, connectContext, connectEditHistory, connectEdiscovery,
  connectProjectChannels, useConnectAdvancedFeatures, useConnectModeration,
} from '@/api/msg';
import { Select } from '@/components/ui/Select';

/**
 * Connect advanced operational surface (PLATREV-20261213-12/13/15/16/18/19).
 * The settings surface already exists (Settings > Connect > Advanced); this is
 * the working surface over the same guarded doors (`/connect/advanced/*`):
 * moderation queue/actions/appeals/repeat offenders (12), eDiscovery
 * search/export + DLP scan (13), project/site channel ensure + lifecycle
 * (15), contextual threads (16), privacy-scoped channel analytics (18) and
 * message edit history (19). Master and every sub-switch are OFF by default;
 * while off this panel renders nothing and every door still refuses
 * server-side. No permission decision lives here.
 */

type Json = Record<string, unknown>;

const L = {
  ar: {
    title: 'Connect المتقدم', moderation: 'الإشراف', ediscovery: 'الاكتشاف وDLP', channels: 'قنوات المشروع',
    context: 'السياق', analytics: 'التحليلات', history: 'تاريخ التعديل', load: 'تحميل', queue: 'قائمة البلاغات',
    offenders: 'المكررون', resolve: 'حسم', appeal: 'استئناف', search: 'بحث', export: 'تصدير', dlp: 'فحص DLP',
    ensure: 'إنشاء/مزامنة قناة موقع', lifecycle: 'دورة الحياة', openContext: 'فتح نقاش سياقي', threads: 'نقاشات السياق',
    overview: 'نظرة عامة', days: 'أيام', messageId: 'معرف الرسالة', threadId: 'معرف النقاش', siteId: 'معرف الموقع',
    subject: 'الموضوع', reason: 'السبب', error: 'رفض الباب أو فشل الطلب', empty: 'لا عناصر',
  },
  en: {
    title: 'Connect advanced', moderation: 'Moderation', ediscovery: 'eDiscovery & DLP', channels: 'Project channels',
    context: 'Context', analytics: 'Analytics', history: 'Edit history', load: 'Load', queue: 'Report queue',
    offenders: 'Repeat offenders', resolve: 'Resolve', appeal: 'Appeal', search: 'Search', export: 'Export', dlp: 'DLP scan',
    ensure: 'Ensure site channel', lifecycle: 'Lifecycle', openContext: 'Open contextual thread', threads: 'Context threads',
    overview: 'Overview', days: 'Days', messageId: 'Message id', threadId: 'Thread id', siteId: 'Site id',
    subject: 'Subject', reason: 'Reason', error: 'The door refused or the request failed', empty: 'No items',
  },
} as const;

function errDetail(e: unknown): string {
  const d = (e as { body?: { detail?: string } } | null)?.body?.detail;
  return d ?? (e instanceof Error ? e.message : '');
}

export function ConnectAdvancedPanel() {
  const { i18n } = useTranslation();
  const t = i18n.language === 'ar' ? L.ar : L.en;
  const features = useConnectAdvancedFeatures();
  const moderation = useConnectModeration();
  const [tab, setTab] = useState<'moderation' | 'ediscovery' | 'channels' | 'context' | 'analytics' | 'history'>('moderation');
  const [out, setOut] = useState<Json | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [messageId, setMessageId] = useState('');
  const [threadId, setThreadId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [subject, setSubject] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('30');
  const [action, setAction] = useState<'hide' | 'restore' | 'dismiss' | 'warn' | 'remove' | 'suspend'>('hide');
  const [lifecycle, setLifecycle] = useState<'sync_members' | 'rename' | 'archive' | 'reopen'>('sync_members');

  if (features.data?.enabled !== true) return null;

  const run = (p: Promise<Json>) => {
    setBusy(true); setError('');
    p.then((r) => setOut(r))
      .catch((e: unknown) => { setOut(null); setError(errDetail(e) || t.error); })
      .finally(() => setBusy(false));
  };
  const items = Array.isArray(out?.items) ? (out.items as Json[]) : [];

  return (
    <section className="card space-y-2 p-3" data-testid="connect-advanced-panel">
      <h2 className="text-sm font-bold">{t.title}</h2>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label={t.title}>
        {(['moderation', 'ediscovery', 'channels', 'context', 'analytics', 'history'] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            className={`btn btn-sm ${tab === k ? 'btn-accent' : ''}`} data-testid={`connect-advanced-tab-${k}`}
            onClick={() => { setTab(k); setOut(null); setError(''); }}>{t[k]}</button>
        ))}
      </div>

      {tab === 'moderation' && (
        <div className="space-y-1" data-testid="connect-advanced-moderation">
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn btn-sm btn-accent" data-testid="connect-advanced-queue" disabled={busy}
              onClick={() => run(moderation.reports('open'))}>{t.queue}</button>
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-offenders" disabled={busy}
              onClick={() => run(moderation.repeatOffenders())}>{t.offenders}</button>
            <Select className="input" data-testid="connect-advanced-resolve-action" value={action}
              onChange={(e) => setAction(e.target.value as typeof action)}>
              {(['hide', 'restore', 'dismiss', 'warn', 'remove', 'suspend'] as const).map((a) => <option key={a} value={a}>{a}</option>)}
            </Select>
          </div>
          {items.length === 0 && out && <p className="text-xs text-mute" data-testid="connect-advanced-empty">{t.empty}</p>}
          {items.map((r) => {
            const id = String(r.id ?? '');
            return (
              <div key={id} className="card flex flex-wrap items-center gap-1 p-2 text-xs" data-testid={`connect-advanced-report-${id}`}>
                <span className="me-auto">{String(r.category ?? '')} · {String(r.status ?? '')} · {id}</span>
                <button type="button" className="btn btn-sm" data-testid={`connect-advanced-resolve-${id}`} disabled={busy}
                  onClick={() => run(moderation.resolve(id, action, reason || undefined))}>{t.resolve}</button>
                <button type="button" className="btn btn-sm" data-testid={`connect-advanced-appeal-${id}`} disabled={busy || reason.trim().length < 3}
                  onClick={() => run(moderation.appeal(id, reason.trim()))}>{t.appeal}</button>
              </div>
            );
          })}
          <input className="input w-full" data-testid="connect-advanced-reason" placeholder={t.reason}
            value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}

      {tab === 'ediscovery' && (
        <div className="space-y-1" data-testid="connect-advanced-ediscovery">
          <input className="input w-full" data-testid="connect-advanced-message-id" placeholder={t.messageId}
            value={messageId} onChange={(e) => setMessageId(e.target.value)} />
          <input className="input w-full" data-testid="connect-advanced-ediscovery-reason" placeholder={t.reason}
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-ediscovery-search" disabled={busy}
              onClick={() => run(connectEdiscovery.search({}, reason || undefined))}>{t.search}</button>
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-ediscovery-export" disabled={busy}
              onClick={() => run(connectEdiscovery.export({}, reason || undefined))}>{t.export}</button>
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-dlp-scan" disabled={busy || !messageId.trim()}
              onClick={() => run(connectEdiscovery.dlpScan(messageId.trim()))}>{t.dlp}</button>
          </div>
        </div>
      )}

      {tab === 'channels' && (
        <div className="space-y-1" data-testid="connect-advanced-channels">
          <input className="input w-full" data-testid="connect-advanced-site-id" placeholder={t.siteId}
            value={siteId} onChange={(e) => setSiteId(e.target.value)} />
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn btn-sm btn-accent" data-testid="connect-advanced-ensure" disabled={busy || !siteId.trim()}
              onClick={() => run(connectProjectChannels.ensure(siteId.trim()))}>{t.ensure}</button>
            <Select className="input" data-testid="connect-advanced-lifecycle-action" value={lifecycle}
              onChange={(e) => setLifecycle(e.target.value as typeof lifecycle)}>
              {(['sync_members', 'rename', 'archive', 'reopen'] as const).map((a) => <option key={a} value={a}>{a}</option>)}
            </Select>
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-lifecycle" disabled={busy || !siteId.trim()}
              onClick={() => run(connectProjectChannels.lifecycle(siteId.trim(), lifecycle))}>{t.lifecycle}</button>
          </div>
        </div>
      )}

      {tab === 'context' && (
        <div className="space-y-1" data-testid="connect-advanced-context">
          <input className="input w-full" data-testid="connect-advanced-context-subject" placeholder={t.subject}
            value={subject} onChange={(e) => setSubject(e.target.value)} />
          <input className="input w-full" data-testid="connect-advanced-context-site" placeholder={t.siteId}
            value={siteId} onChange={(e) => setSiteId(e.target.value)} />
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn btn-sm btn-accent" data-testid="connect-advanced-context-open" disabled={busy || !subject.trim()}
              onClick={() => run(connectContext.open({ context_kind: 'site', subject: subject.trim(), site_id: siteId.trim() || undefined }))}>
              {t.openContext}</button>
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-context-threads" disabled={busy}
              onClick={() => run(connectContext.threads({}))}>{t.threads}</button>
          </div>
        </div>
      )}

      {tab === 'analytics' && (
        <div className="space-y-1" data-testid="connect-advanced-analytics">
          <input className="input w-24" data-testid="connect-advanced-days" placeholder={t.days} inputMode="numeric"
            value={days} onChange={(e) => setDays(e.target.value)} />
          <input className="input w-full" data-testid="connect-advanced-thread-id" placeholder={t.threadId}
            value={threadId} onChange={(e) => setThreadId(e.target.value)} />
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn btn-sm btn-accent" data-testid="connect-advanced-analytics-overview" disabled={busy}
              onClick={() => run(connectAnalytics.overview(Number(days) || undefined))}>{t.overview}</button>
            <button type="button" className="btn btn-sm" data-testid="connect-advanced-analytics-thread" disabled={busy || !threadId.trim()}
              onClick={() => run(connectAnalytics.thread(threadId.trim(), Number(days) || undefined))}>{t.load}</button>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-1" data-testid="connect-advanced-history">
          <input className="input w-full" data-testid="connect-advanced-history-message" placeholder={t.messageId}
            value={messageId} onChange={(e) => setMessageId(e.target.value)} />
          <button type="button" className="btn btn-sm btn-accent" data-testid="connect-advanced-history-load" disabled={busy || !messageId.trim()}
            onClick={() => run(connectEditHistory.of(messageId.trim()))}>{t.load}</button>
        </div>
      )}

      {out && tab !== 'moderation' && (
        <pre className="card max-h-64 overflow-auto p-2 text-xs" data-testid="connect-advanced-result">{JSON.stringify(out, null, 2)}</pre>
      )}
      {error && <p role="alert" className="text-xs text-lateInk" data-testid="connect-advanced-error">{error}</p>}
    </section>
  );
}
