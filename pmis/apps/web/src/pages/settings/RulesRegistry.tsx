import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRuleFires, useRulesCatalogue, type RuleItem } from '@/api/settings';
import { QueryFallback } from '@/components/States';

const KINDS = ['alert_rule', 'automation_flow', 'link_trigger', 'link_fill', 'task_source', 'scenario_rule', 'template_task_rule', 'contractor_rules', 'need_rule', 'scope_flag', 'phase_gate', 'notification_policy', 'company_score'] as const;
const day = (iso: string | null, never: string) => (iso ? iso.slice(0, 10) : never);

/**
 * Settings, Alerts, Rules registry (admin only; contract 0.15.3950, migration 3950, U-12 step 1). One read-only list of every rule that runs by itself.
 * It writes nothing: each rule keeps its own editor, audit and dry run, and this page only opens the editor. Alert rules and link triggers also show
 * their recent fires.
 */
export function RulesRegistry() {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<RuleItem | null>(null);
  const list = useRulesCatalogue(kind, q.trim());
  const fires = useRuleFires(open?.has_fire_log ? open.kind : null, open?.has_fire_log ? open.ref : null);
  if (!list.data) return <QueryFallback queries={[list]} testid="rr-loading" />;
  const ar = i18n.language.startsWith('ar');
  const never = t('rulesRegistry.never');
  return (
    <section className="space-y-4" data-testid="rules-registry">
      <header>
        <h2 className="text-lg font-semibold">{t('rulesRegistry.title')}</h2>
        <p className="text-sm text-mute">{t('rulesRegistry.intro')}</p>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <select className="input" value={kind} aria-label={t('rulesRegistry.col_kind')} data-testid="rr-kind" onChange={(e) => setKind(e.target.value)}>
          <option value="">{t('rulesRegistry.all_kinds')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`rulesRegistry.kind.${k}`)}</option>)}
        </select>
        <input className="input" value={q} placeholder={t('rulesRegistry.search')} aria-label={t('rulesRegistry.search')} data-testid="rr-q" onChange={(e) => setQ(e.target.value)} />
        <span className="text-sm text-mute" data-testid="rr-total">{t('rulesRegistry.total', { n: list.data.total })}</span>
      </div>
      {list.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="rr-empty">{t('rulesRegistry.empty')}</p> : (
        <table className="w-full text-sm" data-testid="rr-table">
          <thead>
            <tr className="text-start text-mute">
              <th className="text-start">{t('rulesRegistry.col_kind')}</th>
              <th className="text-start">{t('rulesRegistry.col_rule')}</th>
              <th className="text-start">{t('rulesRegistry.col_scope')}</th>
              <th className="text-start">{t('rulesRegistry.col_state')}</th>
              <th className="text-start">{t('rulesRegistry.last_fired')}</th>
              <th className="text-start">{t('rulesRegistry.last_edited')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <tr key={`${r.kind}:${r.ref}`} className="border-t border-line align-top" data-testid={`rr-row-${r.kind}-${r.ref}`}>
                <td>{t(`rulesRegistry.kind.${r.kind}`)}</td>
                <td>
                  <div dir="ltr" className="font-semibold">{r.rule_key}</div>
                  <div className="text-xs text-mute">{ar && r.title_ar ? r.title_ar : r.title_en}</div>
                </td>
                <td dir="ltr">{r.scope ?? ''}</td>
                <td>{r.enabled ? t('rulesRegistry.enabled') : t('rulesRegistry.disabled')}</td>
                <td>{day(r.last_fired_at, never)}</td>
                <td>{day(r.last_edited_at, never)}{r.edited_by ? ` (${r.edited_by})` : ''}</td>
                <td className="space-x-2 rtl:space-x-reverse">
                  {r.editor_path ? <Link className="btn px-2 py-1 text-xs" to={r.editor_path} data-testid={`rr-open-${r.kind}-${r.ref}`}>{t('rulesRegistry.open')}</Link> : <span className="text-xs text-mute">{t('rulesRegistry.no_editor')}</span>}
                  {r.has_fire_log && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`rr-fires-${r.ref}`} onClick={() => setOpen(open?.ref === r.ref ? null : r)}>{t('rulesRegistry.fires')}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && (
        <div className="rounded bg-hover p-3 text-sm" data-testid="rr-fire-log">
          <p className="font-semibold" dir="ltr">{open.rule_key}</p>
          {!fires.data ? <QueryFallback queries={[fires]} testid="rr-fires-loading" /> : fires.data.items.length === 0 ? <p className="text-mute">{t('rulesRegistry.no_fires')}</p> : (
            <ul className="mt-1 space-y-0.5 text-xs">
              {fires.data.items.map((f, i) => <li key={i} dir="ltr">{f.fired_at.slice(0, 16).replace('T', ' ')} {f.detail}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
