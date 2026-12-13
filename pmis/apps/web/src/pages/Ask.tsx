import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAsk, useAskExtension, useAskFeatures, type AskAnswer, type AskExtensions } from '@/api/ask';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

/**
 * N-140 "Ask" stage A (migration 3210, contract 0.15.3210): one question box over the workspace data, in English or Arabic.
 * The deterministic engine resolves the phrasing onto the existing read paths (KPI catalogue, saved views, search, reports)
 * and answers with links; every answer is computed as the asking user. Off by default: while `ask.features` is off the page
 * says so and asks nothing. Read-only by construction.
 */
export function Ask() {
  const { t } = useTranslation();
  const feats = useAskFeatures();
  const ask = useAsk();
  const ext = useAskExtension();
  const [extOut, setExtOut] = useState('');
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  if (!feats.data) return <QueryFallback queries={[feats]} testid="ask-loading" />;
  if (!feats.data.enabled)
    return (
      <section className="card mx-auto mt-8 max-w-xl space-y-2 p-4" data-testid="page-ask-off">
        <h1 className="text-lg font-bold">{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
        <p className="text-sm">{t('ask.off')}</p>
      </section>
    );
  const send = () => {
    const question = q.trim();
    if (question.length < 3) return;
    ask.mutate({ question }, { onSuccess: (a) => setAnswer(a) });
  };
  return (
    <section className="mx-auto mt-8 max-w-xl space-y-4" data-testid="page-ask">
      <div>
        <h1 className="text-lg font-bold">{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
      </div>
      <div className="card space-y-3 p-4">
        <label className="block text-sm">
          <span className="sr-only">{t('ask.placeholder')}</span>
          <input
            className="input w-full"
            data-testid="ask-input"
            value={q}
            placeholder={t('ask.placeholder')}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
          />
        </label>
        <button type="button" className="btn btn-accent" data-testid="ask-send" disabled={ask.isPending || q.trim().length < 3} onClick={send}>
          {t('ask.send')}
        </button>
        {ask.isError && <p role="alert" className="text-sm text-lateInk" data-testid="ask-error">{errText(ask.error, t)}</p>}
      </div>
      {answer && (
        <div className="card space-y-3 p-4" data-testid="ask-answer">
          <p className="text-xs font-semibold uppercase text-mute" data-testid="ask-engine">{t(`ask.engine_${answer.engine}`)}</p>
          {answer.confirm_query && !answer.pending && <p className="text-xs text-mute" data-testid="ask-confirm">{t('ask.confirm_note')}</p>}
          {answer.pending && answer.generated && (
            <div className="space-y-2 rounded border border-line p-3" data-testid="ask-pending">
              <p className="text-sm">{t('ask.model_pending')}</p>
              {answer.generated.note && <p className="text-sm text-mute" data-testid="ask-pending-note">{answer.generated.note}</p>}
              <pre className="max-h-40 overflow-auto rounded bg-panel p-2 text-xs" data-testid="ask-pending-filter">{JSON.stringify(answer.generated.filter, null, 2)}</pre>
              <button
                type="button"
                className="btn btn-accent"
                data-testid="ask-confirm-run"
                disabled={ask.isPending}
                onClick={() => ask.mutate({ question: q.trim(), confirmed: answer.generated }, { onSuccess: (a) => setAnswer(a) })}
              >
                {t('ask.confirm_run')}
              </button>
            </div>
          )}
          {answer.text && <p className="whitespace-pre-wrap text-sm" data-testid="ask-text">{answer.text}</p>}
          {answer.citations && answer.citations.length > 0 && (
            <ul className="space-y-1" data-testid="ask-citations">
              {answer.citations.map((c, i) => (
                <li key={i} className="text-sm"><Link className="text-accent hover:underline" to={c.href}>{c.label}</Link></li>
              ))}
            </ul>
          )}
          {answer.digest && (
            <div className="space-y-1" data-testid="ask-digest">
              <p className="text-sm font-semibold" data-testid="ask-digest-title">
                {answer.digest.total > 0 ? t('ask.digest_title', { days: answer.digest.days, total: answer.digest.total }) : t('ask.digest_empty', { days: answer.digest.days })}
              </p>
              <ul className="list-inside list-disc space-y-1 text-sm">
                {answer.digest.items.map((d, i) => (
                  <li key={i} data-testid={`ask-digest-item-${i}`}>
                    {d.link ? <Link className="link" to={d.link}>{d.title}</Link> : d.title} ({d.fires})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {answer.kpis && (
            <ul className="space-y-1" data-testid="ask-kpis">
              {answer.kpis.map((k) => (
                <li key={k.code} className="flex items-center justify-between gap-2 text-sm">
                  <span>{t(`kpi.${k.code}`, { defaultValue: k.code })}</span>
                  <b className="mono">{k.value ?? '—'}{k.unit ? ` ${k.unit}` : ''}</b>
                </li>
              ))}
            </ul>
          )}
          {answer.count && (
            <div data-testid="ask-count">
              <p className="text-sm" data-testid="ask-count-total">{t('ask.count_sites', { total: answer.count.total })}</p>
              {answer.count.sample.length > 0 && (
                <ul className="space-y-1">
                  {answer.count.sample.map((r, i) => (
                    <li key={i} className="text-sm">
                      <Link className="text-accent hover:underline" to={r.href}>{r.title}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {answer.checks && (
            <ul className="space-y-1" data-testid="ask-checks">
              {answer.checks.map((c, i) => (
                <li key={i} className="text-sm">
                  <Link className="text-accent hover:underline" to={c.href}>
                    {c.kind === 'expiry' && t('ask.check_expiry', { name: c.name_en, expired: c.expired, soon: c.soon, days: c.lead_days })}
                    {c.kind === 'failed_jobs' && t('ask.check_failed_jobs', { count: c.count, names: (c.names ?? []).join(', ') })}
                    {c.kind === 'link_health' && t('ask.check_link_health', { count: c.count })}
                    {c.kind === 'team_certs' && t('ask.check_team_certs', { expired: c.expired, soon: c.soon })}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {answer.views && (
            <ul className="space-y-1" data-testid="ask-views">
              {answer.views.map((v) => (
                <li key={v.id} className="text-sm">{v.name}</li>
              ))}
            </ul>
          )}
          {answer.groups && (
            <div className="space-y-2" data-testid="ask-groups">
              {answer.groups.map((g) => (
                <div key={g.type}>
                  <p className="text-xs font-semibold uppercase text-mute">{t(`search.group_${g.type}`, { defaultValue: g.type })}</p>
                  <ul className="space-y-1">
                    {g.items.map((h, i) => (
                      <li key={`${g.type}-${i}`} className="text-sm">
                        <Link className="text-accent hover:underline" to={h.href}>{h.title}</Link>
                        {h.subtitle && <span className="text-mute"> · {h.subtitle}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {answer.report && (
            <p className="text-sm" data-testid="ask-report">
              <Link className="text-accent hover:underline" to={answer.report.href}>
                {answer.report.matched ? t('ask.report_matched', { name: answer.report.matched }) : t('ask.report_templates')}
              </Link>
            </p>
          )}
          {answer.hints && (
            <div data-testid="ask-hints">
              <p className="text-sm">{t('ask.hints_title')}</p>
              <ul className="list-inside list-disc text-sm text-mute">
                {answer.hints.map((h) => (
                  <li key={h}>{t(`ask.hint_${h}`, { defaultValue: h })}</li>
                ))}
              </ul>
            </div>
          )}
          {(() => {
            const flags = (feats.data as { extensions?: AskExtensions }).extensions;
            if (!flags) return null;
            const run = (body: Record<string, unknown>) => ext.mutate(
              { question: q.trim(), answer: answer.text ?? '', sources: answer.sources ?? [], ...body },
              { onSuccess: (r) => setExtOut(JSON.stringify(r, null, 2)) });
            return (
              <div className="flex flex-wrap gap-2" data-testid="ask-extensions">
                {flags.report_from_chat.enabled && <button type="button" className="btn" data-testid="ask-ext-report" onClick={() => run({ action: 'report_from_chat', format: 'markdown' })}>{t('ask.ext_report_from_chat')}</button>}
                {flags.convert.enabled && <button type="button" className="btn" data-testid="ask-ext-convert" onClick={() => run({ action: 'convert', target: 'task' })}>{t('ask.ext_convert')}</button>}
                {flags.glossary.enabled && <button type="button" className="btn" data-testid="ask-ext-glossary" onClick={() => run({ action: 'glossary' })}>{t('ask.ext_glossary')}</button>}
                {flags.research.enabled && <button type="button" className="btn" data-testid="ask-ext-research" onClick={() => run({ action: 'research', execute: true })}>{t('ask.ext_research')}</button>}
                {flags.multi_step.enabled && <button type="button" className="btn" data-testid="ask-ext-multi" onClick={() => run({ action: 'multi_step', execute: true })}>{t('ask.ext_multi_step')}</button>}
                {flags.save_share.enabled && <button type="button" className="btn" data-testid="ask-ext-save" onClick={() => run({ action: 'save_share', share: flags.save_share.allow_share && flags.save_share.allow_external_share })}>{t('ask.ext_save_share')}</button>}
                {flags.save_share.enabled && <button type="button" className="btn" data-testid="ask-ext-saved-list" onClick={() => run({ action: 'save_share', op: 'list' })}>{t('ask.ext_saved_list')}</button>}
                {flags.convert.enabled && <button type="button" className="btn" data-testid="ask-ext-convert-decision" onClick={() => run({ action: 'convert', target: 'decision' })}>{t('ask.ext_convert_decision')}</button>}
              </div>
            );
          })()}
          {extOut && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-panel p-2 text-xs" data-testid="ask-ext-output">{extOut}</pre>}
          {answer.links && answer.links.length > 0 && (
            <p className="flex flex-wrap gap-3 text-sm" data-testid="ask-links">
              {answer.links.map((l) => (
                <Link key={l.key} className="text-accent hover:underline" to={l.href}>{t(`ask.link_${l.key}`, { defaultValue: l.key })}</Link>
              ))}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
