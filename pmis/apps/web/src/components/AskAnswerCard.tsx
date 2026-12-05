import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AskAnswer } from '@/api/ask';

/** The answer of one Ask question as a card (N-140): the Ask page and the Connect > Chat panel (ASK-5) render the same card. */
export function AskAnswerCard({ answer }: { answer: AskAnswer }) {
  const { t } = useTranslation();
  return (
    <div className="card space-y-3 p-4" data-testid="ask-answer">
      <p className="text-xs font-semibold uppercase text-mute" data-testid="ask-engine">{t(`ask.engine_${answer.engine}`)}</p>
      {answer.confirm_query && <p className="text-xs text-mute" data-testid="ask-confirm">{t('ask.confirm_note')}</p>}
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
      {answer.links && answer.links.length > 0 && (
        <p className="flex flex-wrap gap-3 text-sm" data-testid="ask-links">
          {answer.links.map((l) => (
            <Link key={l.key} className="text-accent hover:underline" to={l.href}>{t(`ask.link_${l.key}`, { defaultValue: l.key })}</Link>
          ))}
        </p>
      )}
    </div>
  );
}
