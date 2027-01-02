import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  DATA_GAP_DOMAINS, DATA_GAP_RULE_TYPES, DATA_GAP_SEVERITIES, DATA_GAP_STATUSES,
  downloadDataGapsCsv, useDataGapFindingAct, useDataGapFindings, useDataGapRules, useDataGapScans,
  useDataGapSummary, useDataGapsSettings, useRequestDataGapScan, useSaveDataGapRule, useSetDataGapsSettings,
  type DataGapFinding, type DataGapRule,
} from '@/api/dataGaps';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { Table } from '@/components/Table';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings > Data > Data gaps (migration 202701021245): the deterministic
 * data_gaps engine — findings over the ten domains with lifecycle actions,
 * rules, complete settings, scans and streaming export. The AI advisory
 * layer never gates this screen or the engine.
 */
export function DataGaps() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const settings = useDataGapsSettings();
  const rules = useDataGapRules();
  const summary = useDataGapSummary();
  const [scanCursor, setScanCursor] = useState<string | undefined>(undefined);
  const scans = useDataGapScans(scanCursor);
  const [status, setStatus] = useState('');
  const [domain, setDomain] = useState('');
  const [ruleType, setRuleType] = useState('');
  const [severity, setSeverity] = useState('');
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const findings = useDataGapFindings({
    status: status || undefined, domain: domain || undefined, rule_type: ruleType || undefined,
    severity: severity || undefined, q: q || undefined, cursor,
  });
  const act = useDataGapFindingAct();
  const saveSettings = useSetDataGapsSettings();
  const saveRule = useSaveDataGapRule();
  const requestScan = useRequestDataGapScan();
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [assignee, setAssignee] = useState('');
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [ruleDraft, setRuleDraft] = useState<Partial<DataGapRule> | null>(null);

  if (!settings.data || !findings.data) {
    return <section className="card p-4" data-testid="page-data-gaps"><QueryFallback queries={[settings, findings]} testid="dg-loading" /></section>;
  }
  const cfg = draft ?? settings.data;
  const num = (key: string) => Number(cfg[key] ?? 0);
  const bool = (key: string) => cfg[key] === true;
  const setCfg = (key: string, value: unknown) => setDraft({ ...cfg, [key]: value });
  const toggleList = (key: 'domains' | 'rule_types', value: string, on: boolean) => {
    const list = Array.isArray(cfg[key]) ? [...(cfg[key] as string[])] : [];
    setCfg(key, on ? [...list, value] : list.filter((x) => x !== value));
  };
  const doAct = (f: DataGapFinding, action: string) => {
    if (reason.trim().length < 3) { toast(t('dataGaps.reason_required'), 'err'); return; }
    act.mutate({
      id: f.id, version: f.version, action, reason: reason.trim(),
      until: action === 'snooze' || action === 'waive' ? (until ? new Date(until).toISOString() : null) : null,
      assignee_id: action === 'assign' ? assignee || null : null,
    }, {
      onSuccess: () => toast(t('dataGaps.done')),
      onError: (e) => toast(errText(e, t), 'err'),
    });
  };
  const filters = { status: status || undefined, domain: domain || undefined, rule_type: ruleType || undefined, severity: severity || undefined, q: q || undefined };

  return (
    <section className="card space-y-4 p-4" data-testid="page-data-gaps">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('dataGaps.title')}</h2>
        <span className="text-sm opacity-70">{t('dataGaps.help')}</span>
        <span className="ms-auto flex gap-2">
          <button type="button" className="btn" data-testid="dg-scan"
            onClick={() => requestScan.mutate({ trigger: 'manual', reason: reason.trim() || t('dataGaps.scan_reason') }, {
              onSuccess: () => toast(t('dataGaps.scan_queued')),
              onError: (e) => toast(errText(e, t), 'err'),
            })}>{t('dataGaps.scan_now')}</button>
          <button type="button" className="btn" data-testid="dg-export"
            onClick={() => { void downloadDataGapsCsv(filters).catch((e: unknown) => toast(errText(e, t), 'err')); }}>
            {t('dataGaps.export')}</button>
        </span>
      </header>

      {summary.data && (
        <div className="flex flex-wrap gap-2" data-testid="dg-summary">
          {DATA_GAP_STATUSES.map((s) => (
            <span key={s} className="rounded border px-2 py-1 text-sm">
              {t(`dataGaps.status_${s}`)}: <strong>{summary.data?.by_status?.[s] ?? 0}</strong>
            </span>
          ))}
          <span className="rounded border px-2 py-1 text-sm">{t('dataGaps.sla_breached')}: <strong>{summary.data.sla_breached}</strong></span>
          <span className="rounded border px-2 py-1 text-sm">{t('dataGaps.mine_open')}: <strong>{summary.data.mine_open}</strong></span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Select aria-label={t('dataGaps.status')} value={status} onChange={(e) => { setStatus(e.target.value); setCursor(undefined); }}>
          <option value="">{t('dataGaps.all_statuses')}</option>
          {DATA_GAP_STATUSES.map((s) => <option key={s} value={s}>{t(`dataGaps.status_${s}`)}</option>)}
        </Select>
        <Select aria-label={t('dataGaps.domain')} value={domain} onChange={(e) => { setDomain(e.target.value); setCursor(undefined); }}>
          <option value="">{t('dataGaps.all_domains')}</option>
          {DATA_GAP_DOMAINS.map((d) => <option key={d} value={d}>{t(`dataGaps.domain_${d}`)}</option>)}
        </Select>
        <Select aria-label={t('dataGaps.rule_type')} value={ruleType} onChange={(e) => { setRuleType(e.target.value); setCursor(undefined); }}>
          <option value="">{t('dataGaps.all_rule_types')}</option>
          {DATA_GAP_RULE_TYPES.map((r) => <option key={r} value={r}>{t(`dataGaps.rule_${r}`)}</option>)}
        </Select>
        <Select aria-label={t('dataGaps.severity')} value={severity} onChange={(e) => { setSeverity(e.target.value); setCursor(undefined); }}>
          <option value="">{t('dataGaps.all_severities')}</option>
          {DATA_GAP_SEVERITIES.map((s) => <option key={s} value={s}>{t(`dataGaps.severity_${s}`)}</option>)}
        </Select>
        <input className="input" aria-label={t('dataGaps.search')} placeholder={t('dataGaps.search')} value={q}
          onChange={(e) => { setQ(e.target.value); setCursor(undefined); }} />
        <input className="input" aria-label={t('dataGaps.reason')} placeholder={t('dataGaps.reason')} value={reason}
          onChange={(e) => setReason(e.target.value)} data-testid="dg-reason" />
        <input className="input" type="datetime-local" aria-label={t('dataGaps.until')} value={until}
          onChange={(e) => setUntil(e.target.value)} data-testid="dg-until" />
        <input className="input" aria-label={t('dataGaps.assignee')} placeholder={t('dataGaps.assignee_id')} value={assignee}
          onChange={(e) => setAssignee(e.target.value)} data-testid="dg-assignee" />
      </div>

      <div className="overflow-x-auto">
        <Table caption={t('dataGaps.findings')} className="w-full text-sm" data-testid="dg-table">
          <thead><tr>
            <th>{t('dataGaps.rule')}</th><th>{t('dataGaps.domain')}</th><th>{t('dataGaps.entity')}</th>
            <th>{t('dataGaps.field')}</th><th>{t('dataGaps.severity')}</th><th>{t('dataGaps.status')}</th>
            <th>{t('dataGaps.assignee')}</th><th>{t('dataGaps.due')}</th><th>{t('dataGaps.actions')}</th>
          </tr></thead>
          <tbody>
            {findings.data.items.map((f) => (
              <tr key={f.id} data-testid={`dg-row-${f.id}`}>
                <td>{(i18n.language.startsWith('ar') ? f.rule_title_ar : f.rule_title_en) ?? f.rule_title_en ?? f.rule_code}</td>
                <td>{t(`dataGaps.domain_${f.domain}`)}</td>
                <td>{f.deep_link ? <Link to={f.deep_link}>{f.entity_type}: {f.entity_id}</Link> : `${f.entity_type}: ${f.entity_id}`}</td>
                <td>{f.field_code ?? '—'}</td>
                <td>{t(`dataGaps.severity_${f.severity}`)}</td>
                <td>{t(`dataGaps.status_${f.status}`)}</td>
                <td>{f.assignee?.display_name ?? f.assignee_id ?? '—'}</td>
                <td>{f.due_at ? fmtDateTime(f.due_at, i18n.language) : '—'}</td>
                <td className="whitespace-nowrap">
                  {(['acknowledge', 'snooze', 'waive', 'resolve', 'reopen', 'assign'] as const).map((a) => (
                    <button key={a} type="button" className="btn btn-sm" data-testid={`dg-act-${a}-${f.id}`}
                      onClick={() => doAct(f, a)}>{t(`dataGaps.act_${a}`)}</button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span>{t('dataGaps.total', { total: findings.data.total ?? findings.data.items.length })}</span>
        {findings.data.has_more && findings.data.next_cursor && (
          <button type="button" className="btn" data-testid="dg-next"
            onClick={() => setCursor(findings.data?.next_cursor ?? undefined)}>{t('dataGaps.next')}</button>
        )}
      </div>

      <details>
        <summary className="font-bold">{t('dataGaps.rules')}</summary>
        <div className="overflow-x-auto">
          <Table caption={t('dataGaps.rules')} className="w-full text-sm" data-testid="dg-rules-table">
            <thead><tr><th>{t('dataGaps.code')}</th><th>{t('dataGaps.domain')}</th><th>{t('dataGaps.rule_type')}</th>
              <th>{t('dataGaps.field')}</th><th>{t('dataGaps.severity')}</th><th>{t('dataGaps.sla_hours')}</th>
              <th>{t('dataGaps.enabled')}</th><th>{t('dataGaps.actions')}</th></tr></thead>
            <tbody>
              {(rules.data?.items ?? []).map((r) => (
                <tr key={r.id}>
                  <td>{r.code}</td><td>{t(`dataGaps.domain_${r.domain}`)}</td><td>{t(`dataGaps.rule_${r.rule_type}`)}</td>
                  <td>{r.field_code ?? '—'}</td><td>{t(`dataGaps.severity_${r.severity}`)}</td><td>{r.sla_hours}</td>
                  <td>{r.enabled ? t('dataGaps.yes') : t('dataGaps.no')}</td>
                  <td><button type="button" className="btn btn-sm" onClick={() => setRuleDraft(r)}>{t('dataGaps.edit')}</button></td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        {ruleDraft && (
          <form className="flex flex-wrap gap-2" onSubmit={(e) => {
            e.preventDefault();
            saveRule.mutate({
              id: ruleDraft.id ?? null, version: ruleDraft.version ?? 0,
              code: ruleDraft.code, domain: ruleDraft.domain, rule_type: ruleDraft.rule_type,
              field_code: ruleDraft.field_code ?? null, title_en: ruleDraft.title_en, title_ar: ruleDraft.title_ar ?? null,
              severity: ruleDraft.severity ?? 'medium', sla_hours: Number(ruleDraft.sla_hours ?? 72),
              params: ruleDraft.params ?? {}, enabled: ruleDraft.enabled !== false,
              reason: reason.trim(),
            }, { onSuccess: () => { toast(t('dataGaps.done')); setRuleDraft(null); }, onError: (err) => toast(errText(err, t), 'err') });
          }}>
            <input className="input" aria-label={t('dataGaps.code')} value={ruleDraft.code ?? ''} required
              onChange={(e) => setRuleDraft({ ...ruleDraft, code: e.target.value })} />
            <Select aria-label={t('dataGaps.domain')} value={ruleDraft.domain ?? 'sites'}
              onChange={(e) => setRuleDraft({ ...ruleDraft, domain: e.target.value })}>
              {DATA_GAP_DOMAINS.map((d) => <option key={d} value={d}>{t(`dataGaps.domain_${d}`)}</option>)}
            </Select>
            <Select aria-label={t('dataGaps.rule_type')} value={ruleDraft.rule_type ?? 'required_missing'}
              onChange={(e) => setRuleDraft({ ...ruleDraft, rule_type: e.target.value })}>
              {DATA_GAP_RULE_TYPES.map((r) => <option key={r} value={r}>{t(`dataGaps.rule_${r}`)}</option>)}
            </Select>
            <input className="input" aria-label={t('dataGaps.title_en')} value={ruleDraft.title_en ?? ''} required
              onChange={(e) => setRuleDraft({ ...ruleDraft, title_en: e.target.value })} />
            <input className="input" aria-label={t('dataGaps.field')} value={ruleDraft.field_code ?? ''} placeholder={t('dataGaps.field')}
              onChange={(e) => setRuleDraft({ ...ruleDraft, field_code: e.target.value || null })} />
            <input className="input" aria-label={t('dataGaps.title_ar')} value={ruleDraft.title_ar ?? ''} placeholder={t('dataGaps.title_ar')}
              onChange={(e) => setRuleDraft({ ...ruleDraft, title_ar: e.target.value || null })} />
            <Select aria-label={t('dataGaps.severity')} value={ruleDraft.severity ?? 'medium'}
              onChange={(e) => setRuleDraft({ ...ruleDraft, severity: e.target.value })}>
              {DATA_GAP_SEVERITIES.map((s) => <option key={s} value={s}>{t(`dataGaps.severity_${s}`)}</option>)}
            </Select>
            <input className="input w-32" type="number" min={0} aria-label={t('dataGaps.min_age_days')}
              value={Number((ruleDraft.params as { min_age_days?: number } | undefined)?.min_age_days ?? 0)}
              onChange={(e) => setRuleDraft({ ...ruleDraft, params: { ...(ruleDraft.params ?? {}), min_age_days: Number(e.target.value) } })} />
            <input className="input" type="number" min={1} aria-label={t('dataGaps.sla_hours')} value={ruleDraft.sla_hours ?? 72}
              onChange={(e) => setRuleDraft({ ...ruleDraft, sla_hours: Number(e.target.value) })} />
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={ruleDraft.enabled !== false}
                onChange={(e) => setRuleDraft({ ...ruleDraft, enabled: e.target.checked })} />{t('dataGaps.enabled')}
            </label>
            <button type="submit" className="btn" data-testid="dg-rule-save">{t('dataGaps.save')}</button>
          </form>
        )}
        <button type="button" className="btn" data-testid="dg-rule-new"
          onClick={() => setRuleDraft({ domain: 'sites', rule_type: 'required_missing', severity: 'medium', sla_hours: 72, enabled: true })}>
          {t('dataGaps.new_rule')}</button>
      </details>

      <details>
        <summary className="font-bold">{t('dataGaps.settings')}</summary>
        <div className="space-y-2">
          {(['enabled', 'scheduled_scans', 'event_scans', 'notify_assignee', 'notify_on_sla_breach'] as const).map((k) => (
            <SwitchRow key={k} label={t(`dataGaps.cfg_${k}`)} checked={bool(k)} onChange={(v) => setCfg(k, v)} />
          ))}
          {(['scan_interval_hours', 'default_sla_hours', 'waiver_max_days', 'snooze_max_days'] as const).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">{t(`dataGaps.cfg_${k}`)}
              <input className="input w-32" type="number" min={1} value={num(k)}
                onChange={(e) => setCfg(k, Number(e.target.value))} /></label>
          ))}
          <label className="flex items-center gap-2 text-sm">{t('dataGaps.cfg_default_assignee_id')}
            <input className="input w-80" aria-label={t('dataGaps.cfg_default_assignee_id')}
              value={(cfg.default_assignee_id as string | null) ?? ''}
              onChange={(e) => setCfg('default_assignee_id', e.target.value || null)} /></label>
          <div className="flex flex-wrap gap-2">
            {DATA_GAP_DOMAINS.map((d) => (
              <label key={d} className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={Array.isArray(cfg.domains) && (cfg.domains as string[]).includes(d)}
                  onChange={(e) => toggleList('domains', d, e.target.checked)} />{t(`dataGaps.domain_${d}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {DATA_GAP_RULE_TYPES.map((r) => (
              <label key={r} className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={Array.isArray(cfg.rule_types) && (cfg.rule_types as string[]).includes(r)}
                  onChange={(e) => toggleList('rule_types', r, e.target.checked)} />{t(`dataGaps.rule_${r}`)}
              </label>
            ))}
          </div>
          <button type="button" className="btn" data-testid="dg-settings-save"
            onClick={() => saveSettings.mutate({
              version: settings.data.version,
              enabled: bool('enabled'), scheduled_scans: bool('scheduled_scans'), event_scans: bool('event_scans'),
              scan_interval_hours: num('scan_interval_hours'), notify_assignee: bool('notify_assignee'),
              notify_on_sla_breach: bool('notify_on_sla_breach'), default_sla_hours: num('default_sla_hours'),
              waiver_max_days: num('waiver_max_days'), snooze_max_days: num('snooze_max_days'),
              default_assignee_id: (cfg.default_assignee_id as string | null) ?? null,
              domains: cfg.domains, rule_types: cfg.rule_types, reason: reason.trim(),
            }, { onSuccess: () => { toast(t('dataGaps.done')); setDraft(null); }, onError: (e) => toast(errText(e, t), 'err') })}>
            {t('dataGaps.save')}</button>
        </div>
      </details>

      <details>
        <summary className="font-bold">{t('dataGaps.scans')}</summary>
        <Table caption={t('dataGaps.scans')} className="w-full text-sm" data-testid="dg-scans-table">
          <thead><tr><th>{t('dataGaps.trigger')}</th><th>{t('dataGaps.status')}</th><th>{t('dataGaps.queued')}</th><th>{t('dataGaps.counts')}</th></tr></thead>
          <tbody>
            {(scans.data?.items ?? []).map((s) => (
              <tr key={s.id}><td>{s.trigger_kind}</td><td>{s.status}</td>
                <td>{fmtDateTime(s.queued_at, i18n.language)}</td><td>{JSON.stringify(s.counts)}</td></tr>
            ))}
          </tbody>
        </Table>
        {scans.data?.has_more && scans.data.next_cursor && (
          <button type="button" className="btn" data-testid="dg-scans-next"
            onClick={() => setScanCursor(scans.data?.next_cursor ?? undefined)}>{t('dataGaps.next')}</button>
        )}
      </details>
    </section>
  );
}
