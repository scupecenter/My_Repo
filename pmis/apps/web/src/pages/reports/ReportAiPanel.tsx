import { useState } from 'react';
import { MessagesSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useReportAiAnomalies, useReportAiAnomalyAction, useReportAiAnomalyScan, useReportAiConfirm, useReportAiOutputs, useReportAiSend,
  useReportAiSettings, useReportAiSettingsSave, useReportAiSummary, useReportAiVariance,
  useReportConversationCreate, useReportConversationSave, useReportConversationTurn,
} from '@/api/reportAi';


interface ClarificationOption { value: string; label_en: string; label_ar: string; effect_en: string; effect_ar: string }
interface Clarification { code: string; question_en: string; question_ar: string; options: ClarificationOption[] }
interface PreviewColumn { code: string; label_en: string; label_ar: string }
interface PreviewCitation { id: string; value: number; label_en: string; label_ar: string; source: string; as_of: string; formula: string | null }
interface ConversationPreview {
  narrative: string;
  plan?: { intent: string; query_id: string; plan_hash: string; grain?: string; timezone?: string };
  chart?: { type: string; series: { label: string; value: number; citation_id?: string }[] };
  mobile?: { columns: PreviewColumn[]; rows: Record<string, unknown>[] };
  citations?: PreviewCitation[];
}
interface ConversationData {
  definition?: Record<string, unknown>;
  definition_diff?: { path: string }[];
  clarifications?: Clarification[];
  preview?: ConversationPreview | null;
}

/**
 * Conversational Customized Reports (11721): Ask is clearly present in Report
 * Center, opens beside the work without blocking the table, keeps structured
 * definition state across turns, shows clarification options, definition diff,
 * executed plan, table/chart/narrative preview and citations from one run.
 */
export function ReportAiPanel({ reportKey, reportViewId }: { reportKey?: string; reportViewId?: string }) {
  const { i18n } = useTranslation(); const ar = i18n.language === 'ar';
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [reason, setReason] = useState('');
  const [metric, setMetric] = useState('');
  const create = useReportConversationCreate();
  const turn = useReportConversationTurn();
  const save = useReportConversationSave();
  const summary = useReportAiSummary();
  const variance = useReportAiVariance();
  const settings = useReportAiSettings(open);
  const outputs = useReportAiOutputs(open);
  const anomalies = useReportAiAnomalies(open);
  const confirm = useReportAiConfirm();
  const send = useReportAiSend();
  const saveSettings = useReportAiSettingsSave();
  const scan = useReportAiAnomalyScan();
  const anomalyAction = useReportAiAnomalyAction();
  const [settingsError, setSettingsError] = useState('');
  // The settings form is derived from the loaded settings; an edit is kept as a
  // draft keyed to that exact settings object, so a refetch (e.g. after save)
  // re-derives the form from the server values without an effect copying state.
  const [settingsDraft, setSettingsDraft] = useState<{
    source: unknown; killSwitch: boolean; requireConfirmation: boolean; summaryMaxChars: number; bandsText: string;
  } | null>(null);
  const settingsForm = settingsDraft && settingsDraft.source === settings.data ? settingsDraft : {
    source: settings.data,
    killSwitch: settings.data?.kill_switch ?? false,
    requireConfirmation: settings.data?.require_confirmation ?? true,
    summaryMaxChars: settings.data?.summary_max_chars ?? 4000,
    bandsText: JSON.stringify(settings.data?.anomaly_bands ?? {}, null, 2),
  };
  const { killSwitch, requireConfirmation, summaryMaxChars, bandsText } = settingsForm;
  const updateSettingsForm = (patch: Partial<typeof settingsForm>) => setSettingsDraft({ ...settingsForm, ...patch });
  const saveReportAiSettings = () => {
    if (!settings.data) return;
    let bands: Record<string, { low: number; high: number; severity: 'info' | 'warning' | 'high' }>;
    try { bands = JSON.parse(bandsText) as typeof bands; } catch { setSettingsError(ar ? 'نطاقات الشذوذ ليست JSON صالحًا.' : 'Anomaly bands are not valid JSON.'); return; }
    setSettingsError('');
    saveSettings.mutate({ version: settings.data.version, kill_switch: killSwitch, require_confirmation: requireConfirmation,
      summary_max_chars: summaryMaxChars, anomaly_bands: bands, reason: reason.trim() });
  };
  const data = (turn.data ?? create.data) as ConversationData | undefined;
  const preview = data?.preview ?? undefined;
  const sendTurn = () => {
    const text = message.trim(); if (!text) return;
    if (conversationId) turn.mutate({ id: conversationId, message: text, lang: ar ? 'ar' : 'en' });
    else create.mutate({ report_key: reportKey, message: text, lang: ar ? 'ar' : 'en' },
      { onSuccess: (r) => setConversationId(String((r as Record<string, unknown>).id ?? '')) });
    setMessage('');
  };
  return (
    <section aria-label={ar ? 'اسأل Ask لبناء تقرير مخصص' : 'Ask to build a customized report'} data-testid="report-ai-panel" className="print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="report-ai-open" aria-expanded={open}
          aria-controls="report-ai-body" onClick={() => setOpen((v) => !v)}>
          <MessagesSquare size={16} />{ar ? 'اسأل Ask — تقرير مخصص بالحوار' : 'Ask — customized report by conversation'}
        </button>
        <span className="text-xs text-mute">{ar ? 'حوار متعدد الأدوار دون حجب الجدول؛ كل رقم باستشهاد.' : 'Multi-turn dialogue without blocking the table; every number cited.'}</span>
      </div>
      {open && (
        <aside id="report-ai-body" data-testid="report-ai-body" className="card mt-2 space-y-3 p-4">
          {settings.data?.kill_switch && <p role="alert">{ar ? 'ذكاء التقارير متوقف بمفتاح الإيقاف.' : 'Report AI is stopped by the kill switch.'}</p>}
          <label className="block text-sm">{ar ? 'رسالتك' : 'Your message'}
            <input className="input block w-full" data-testid="report-ai-message" value={message} maxLength={2000}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={ar ? 'مثال: المشاكل حسب الحالة آخر 30 يومًا' : 'e.g. Issues by state, last 30 days'} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" data-testid="report-ai-send-turn"
              disabled={!message.trim() || create.isPending || turn.isPending} onClick={sendTurn}>{ar ? 'إرسال' : 'Send'}</button>
            <button type="button" className="btn" data-testid="report-ai-save" disabled={!conversationId || save.isPending}
              onClick={() => save.mutate({ id: conversationId })}>{ar ? 'حفظ التعريف' : 'Save definition'}</button>
            {reportViewId && <button type="button" className="btn" disabled={summary.isPending}
              onClick={() => summary.mutate({ report_view_id: reportViewId })}>{ar ? 'ملخص تنفيذي' : 'Executive summary'}</button>}
          </div>
          {!!data?.clarifications?.length && (
            <div data-testid="report-ai-clarifications" className="space-y-2">
              {data.clarifications.map((c) => (
                <div key={c.code}><strong>{ar ? c.question_ar : c.question_en}</strong>
                  <div className="flex flex-wrap gap-2">{c.options.map((o) => (
                    <button key={o.value} type="button" className="btn" title={ar ? o.effect_ar : o.effect_en}
                      onClick={() => setMessage(o.value)}>{ar ? o.label_ar : o.label_en}</button>))}
                  </div></div>))}
            </div>)}
          {data?.definition && <details data-testid="report-ai-definition"><summary>{ar ? 'تعريف التقرير المنظم' : 'Structured report definition'}</summary>
            <pre className="overflow-x-auto text-xs">{JSON.stringify(data.definition, null, 2)}</pre></details>}
          {!!data?.definition_diff?.length && <p data-testid="report-ai-diff" className="text-xs">
            {data.definition_diff.map((d) => d.path).join(', ')}</p>}
          {preview && <div data-testid="report-ai-preview" className="space-y-2">
            <p data-testid="report-ai-narrative">{preview.narrative}</p>
            <details><summary>{ar ? 'خطة الاستعلام المنفذة' : 'Executed query plan'}</summary>
              <p className="text-xs">{preview.plan?.intent} · {preview.plan?.query_id} · {preview.plan?.plan_hash}
                {preview.plan?.grain ? ` · ${preview.plan.grain}` : ''}{preview.plan?.timezone ? ` · ${preview.plan.timezone}` : ''}</p></details>
            {!!preview.chart?.series.length && (
              <ul className="space-y-1" data-testid="report-ai-chart" aria-label={ar ? 'الرسم' : 'Chart'}>
                {preview.chart.series.map((s) => (
                  <li key={s.label} className="flex items-center gap-2 text-sm">
                    <span className="w-32 truncate">{s.label || '-'}</span>
                    <span className="h-4 rounded bg-accentSoft border border-line"
                      style={{ width: `${Math.max(2, (s.value / Math.max(1, ...preview.chart!.series.map((x) => x.value))) * 100)}%` }} />
                    <span>{s.value}{s.citation_id ? ` [${s.citation_id}]` : ''}</span>
                  </li>))}
              </ul>)}
            <div className="overflow-x-auto" role="table" data-testid="report-ai-mini-table">
              <div role="row" className="flex">{preview.mobile?.columns?.map((c) => <span role="columnheader" key={c.code} className="min-w-24 flex-1 p-2 text-start font-semibold">{ar ? c.label_ar : c.label_en}</span>)}</div>
              {preview.mobile?.rows?.map((r, i) => <div role="row" key={i} className="flex border-t border-line">
                {preview.mobile?.columns.map((c) => <span role="cell" key={c.code} className="min-w-24 flex-1 p-2">{String(r[c.code] ?? '')}</span>)}</div>)}
            </div>
            <ul className="text-xs" data-testid="report-ai-citations">{preview.citations?.slice(0, 20).map((c) => (
              <li key={c.id}>[{c.id}] {ar ? c.label_ar : c.label_en}: {c.value} · {c.source} · {c.as_of} · {c.formula ?? ''}</li>))}</ul>
          </div>}
          {summary.data && <p data-testid="ai-summary">{summary.data.text}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{ar ? 'مقياس الانحراف' : 'Variance metric'}
              <input className="input block" value={metric} onChange={(e) => setMetric(e.target.value)} /></label>
            <button type="button" className="btn" disabled={!metric.trim() || variance.isPending}
              onClick={() => variance.mutate({ metric_key: metric.trim() })}>{ar ? 'شرح الانحراف' : 'Explain variance'}</button>
          </div>
          {variance.data && <p data-testid="ai-variance">{variance.data.text}</p>}
          <h3>{ar ? 'الشذوذ المفتوح' : 'Open anomalies'}</h3>
          <button type="button" className="btn" data-testid="report-ai-anomaly-scan" disabled={scan.isPending}
            onClick={() => scan.mutate()}>{ar ? 'مسح الشذوذ الآن' : 'Scan anomalies now'}</button>
          {scan.data && <p data-testid="report-ai-scan-status" className="text-xs">{scan.data.status} · {scan.data.checked}</p>}
          <ul data-testid="ai-anomalies">{anomalies.data?.map((a) => (
            <li key={a.id}>{a.metric_key}: {a.observed_value ?? 'unknown'} ({a.severity})
              <button type="button" className="btn" disabled={!reason.trim() || anomalyAction.isPending}
                onClick={() => anomalyAction.mutate({ id: a.id, action: 'acknowledge', reason: reason.trim() })}>{ar ? 'إقرار' : 'Acknowledge'}</button>
              <button type="button" className="btn" disabled={!reason.trim() || anomalyAction.isPending}
                onClick={() => anomalyAction.mutate({ id: a.id, action: 'dismiss', reason: reason.trim() })}>{ar ? 'رفض' : 'Dismiss'}</button>
            </li>))}</ul>
          {settings.data?.can_edit && (
            <fieldset data-testid="report-ai-settings-form" className="space-y-2 border border-line p-3">
              <legend>{ar ? 'إعدادات ذكاء التقارير (المدير)' : 'Report AI settings (admin)'}</legend>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="report-ai-kill-switch" checked={killSwitch} onChange={(e) => updateSettingsForm({ killSwitch: e.target.checked })} />
                {ar ? 'مفتاح الإيقاف' : 'Kill switch'}</label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="report-ai-require-confirmation" checked={requireConfirmation} onChange={(e) => updateSettingsForm({ requireConfirmation: e.target.checked })} />
                {ar ? 'تأكيد بشري قبل الإرسال' : 'Human confirmation before sending'}</label>
              <label className="block text-sm">{ar ? 'الحد الأقصى لحروف الملخص' : 'Summary max characters'}
                <input type="number" className="input block" min={500} max={20000} value={summaryMaxChars}
                  onChange={(e) => updateSettingsForm({ summaryMaxChars: Number(e.target.value) })} /></label>
              <label className="block text-sm">{ar ? 'نطاقات الشذوذ JSON: {"metric_key":{"low":0,"high":100,"severity":"warning"}}' : 'Anomaly bands JSON: {"metric_key":{"low":0,"high":100,"severity":"warning"}}'}
                <textarea className="input block w-full" data-testid="report-ai-anomaly-bands" rows={4} value={bandsText}
                  onChange={(e) => updateSettingsForm({ bandsText: e.target.value })} /></label>
              {settingsError && <p role="alert">{settingsError}</p>}
              <button type="button" className="btn btn-primary" data-testid="report-ai-settings-save"
                disabled={!reason.trim() || saveSettings.isPending} onClick={saveReportAiSettings}>
                {ar ? 'حفظ الإعدادات' : 'Save settings'}</button>
            </fieldset>)}
          <label className="block text-sm">{ar ? 'السبب (تأكيد/إرسال/إعدادات/شذوذ)' : 'Reason (confirm / send / settings / anomaly)'}
            <input className="input block w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <ul data-testid="ai-outputs">{outputs.data?.map((o) => (
            <li key={o.id}>{o.feature} — {o.status}
              {o.status === 'draft' && <button type="button" className="btn" disabled={!reason.trim()}
                onClick={() => confirm.mutate({ id: o.id, reason: reason.trim() })}>{ar ? 'تأكيد' : 'Confirm'}</button>}
              {o.status === 'confirmed' && <button type="button" className="btn" disabled={!reason.trim()}
                onClick={() => send.mutate({ id: o.id, reason: reason.trim() })}>{ar ? 'إرسال' : 'Send'}</button>}
            </li>))}</ul>
        </aside>)}
    </section>
  );
}
