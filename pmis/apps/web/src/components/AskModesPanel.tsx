import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAskExtension } from '@/api/ask';

/**
 * Ask modes surface (PLATREV-20261213-06/07/10/11): the operational UI for the
 * Ask extension doors that already exist server-side (`POST /ask/extensions`,
 * each extension OFF by default in Settings > Ask; a refused door shows its
 * plain error here, nothing is faked client-side).
 *
 * - 06 multi-step: visible plan first, execute step by step, checkpoint with
 *   resume, write steps stop at awaiting_confirmation until the user confirms.
 * - 07 compare: 2+ items side by side, aligned fields, cited deltas from the
 *   server, markdown export when the setting allows it.
 * - 10 saved/shared: list, open (permission re-checked server-side at open),
 *   bookmark, share to named users/groups, revoke.
 * - 11 research: research plan, execute, cited dossier with contradictions,
 *   gaps and limits; external sources only when settings allow egress.
 *
 * No permission decision lives here: every call goes through the one guarded
 * extension door and RLS/citations stay server-side.
 */

type Json = Record<string, unknown>;
type Mode = 'multi_step' | 'compare' | 'saved' | 'research';

const L = {
  ar: {
    title: 'أنماط Ask', multi: 'متعدد الخطوات', compare: 'مقارنة', saved: 'المحفوظة والمشاركة', research: 'بحث',
    question: 'السؤال', plan: 'عرض الخطة', execute: 'تنفيذ', resume: 'استئناف من نقطة التوقف',
    confirmWrite: 'أؤكد خطوات الكتابة', awaiting: 'بانتظار التأكيد', checkpoint: 'نقطة التوقف',
    itemsHint: 'عنصر في كل سطر: الاسم | حقل=قيمة | حقل=قيمة', exportMd: 'تصدير Markdown',
    list: 'عرض المحفوظة', open: 'فتح', bookmark: 'إشارة مرجعية', share: 'مشاركة', revoke: 'إلغاء المشاركة',
    grantees: 'معرفات مستخدمين/مجموعات (UUID، فاصلة بينها)', dossier: 'الملف المستشهد به',
    contradictions: 'تناقضات', limits: 'حدود وفجوات', sources: 'مصادر', error: 'رفض الباب أو فشل الطلب',
    delta: 'الفروق', empty: 'لا نتائج بعد',
  },
  en: {
    title: 'Ask modes', multi: 'Multi-step', compare: 'Compare', saved: 'Saved & shared', research: 'Research',
    question: 'Question', plan: 'Show plan', execute: 'Execute', resume: 'Resume from checkpoint',
    confirmWrite: 'Confirm write steps', awaiting: 'Awaiting confirmation', checkpoint: 'Checkpoint',
    itemsHint: 'One item per line: label | field=value | field=value', exportMd: 'Export markdown',
    list: 'List saved', open: 'Open', bookmark: 'Bookmark', share: 'Share', revoke: 'Revoke share',
    grantees: 'User/group ids (UUID, comma separated)', dossier: 'Cited dossier',
    contradictions: 'Contradictions', limits: 'Limits & gaps', sources: 'Sources', error: 'The door refused or the request failed',
    delta: 'Deltas', empty: 'Nothing yet',
  },
} as const;

function parseCompareItems(text: string): { label: string; fields: Record<string, string | number> }[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [label, ...rest] = line.split('|').map((s) => s.trim());
    const fields: Record<string, string | number> = {};
    for (const part of rest) {
      const eq = part.indexOf('=');
      if (eq < 1) continue;
      const key = part.slice(0, eq).trim();
      const raw = part.slice(eq + 1).trim();
      const num = Number(raw);
      fields[key] = raw !== '' && Number.isFinite(num) ? num : raw;
    }
    return { label: label ?? '', fields };
  }).filter((i) => i.label);
}

function errDetail(e: unknown): string {
  const d = (e as { body?: { detail?: string }; message?: string } | null)?.body?.detail;
  return d ?? (e instanceof Error ? e.message : '');
}

export function AskModesPanel() {
  const { i18n } = useTranslation();
  const t = i18n.language === 'ar' ? L.ar : L.en;
  const ext = useAskExtension();
  const [mode, setMode] = useState<Mode>('multi_step');
  const [question, setQuestion] = useState('');
  const [itemsText, setItemsText] = useState('');
  const [confirmWrite, setConfirmWrite] = useState(false);
  const [grantees, setGrantees] = useState('');
  const [out, setOut] = useState<Json | null>(null);
  const [error, setError] = useState('');

  const run = (body: Json) => {
    setError('');
    ext.mutate(body, {
      onSuccess: (r) => setOut(r as Json),
      onError: (e) => { setOut(null); setError(errDetail(e) || t.error); },
    });
  };

  const plan = Array.isArray(out?.plan) ? (out.plan as Json[]) : [];
  const results = Array.isArray(out?.results) ? (out.results as Json[]) : [];
  const checkpoint = (out?.checkpoint ?? null) as Json | null;
  const dossier = (out?.dossier ?? null) as Json | null;
  const chats = Array.isArray(out?.chats) ? (out.chats as Json[]) : [];
  const rows = Array.isArray(out?.rows) ? (out.rows as Json[]) : [];

  return (
    <section className="space-y-2 p-1" data-testid="ask-modes">
      <p><Link className="underline" to="/ai/design48/ask29">Ask writing, dialogue and integration</Link></p>
      <h3 className="text-sm font-bold">{t.title}</h3>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label={t.title}>
        {(['multi_step', 'compare', 'saved', 'research'] as Mode[]).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m}
            className={`btn btn-sm ${mode === m ? 'btn-accent' : ''}`} data-testid={`ask-mode-${m}`}
            onClick={() => { setMode(m); setOut(null); setError(''); }}>
            {m === 'multi_step' ? t.multi : m === 'compare' ? t.compare : m === 'saved' ? t.saved : t.research}
          </button>
        ))}
      </div>

      {(mode === 'multi_step' || mode === 'research') && (
        <div className="space-y-1" data-testid={`ask-mode-panel-${mode}`}>
          <input className="input w-full" data-testid="ask-modes-question" placeholder={t.question}
            value={question} onChange={(e) => setQuestion(e.target.value)} />
          {mode === 'multi_step' && (
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" data-testid="ask-modes-confirm-write" checked={confirmWrite}
                onChange={(e) => setConfirmWrite(e.target.checked)} />{t.confirmWrite}
            </label>
          )}
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn btn-sm" data-testid="ask-modes-plan" disabled={!question.trim() || ext.isPending}
              onClick={() => run({ action: mode, question: question.trim() })}>{t.plan}</button>
            <button type="button" className="btn btn-sm btn-accent" data-testid="ask-modes-execute" disabled={!question.trim() || ext.isPending}
              onClick={() => run({ action: mode, question: question.trim(), execute: true, confirm_write: confirmWrite })}>{t.execute}</button>
            {checkpoint && checkpoint.done !== true && typeof checkpoint.resume_from === 'number' && (
              <button type="button" className="btn btn-sm" data-testid="ask-modes-resume" disabled={ext.isPending}
                onClick={() => run({ action: mode, question: question.trim(), execute: true, confirm_write: confirmWrite, resume_from: checkpoint.resume_from })}>
                {t.resume} ({String(checkpoint.resume_from)}/{String(checkpoint.total ?? '')})
              </button>
            )}
          </div>
          {plan.length > 0 && (
            <ol className="list-decimal space-y-0.5 ps-5 text-xs" data-testid="ask-modes-plan-list">
              {plan.map((s, i) => (
                <li key={i}>{String(s.question ?? '')}
                  {s.requires_confirmation === true && <span className="ms-1 chip bg-card2" data-testid={`ask-modes-write-step-${i}`}>{t.awaiting}</span>}
                </li>
              ))}
            </ol>
          )}
          {results.length > 0 && (
            <div className="space-y-1" data-testid="ask-modes-results">
              {results.map((r, i) => (
                <div key={i} className="card p-2 text-xs">
                  <p className="font-semibold">{String(r.step ?? '')}</p>
                  {r.status === 'awaiting_confirmation'
                    ? <p role="alert" data-testid={`ask-modes-awaiting-${i}`}>{t.awaiting}</p>
                    : <p className="whitespace-pre-wrap">{String(r.text ?? '')}</p>}
                  {Array.isArray(r.sources) && r.sources.length > 0 && (
                    <p className="text-mute">{t.sources}: {(r.sources as Json[]).map((s) => String(s.display ?? s.entity ?? '')).join(' · ')}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          {checkpoint && (
            <p className="text-xs text-mute" data-testid="ask-modes-checkpoint">
              {t.checkpoint}: {String(checkpoint.next_index ?? '')}/{String(checkpoint.total ?? '')}
            </p>
          )}
          {dossier && (
            <div className="card space-y-1 p-2 text-xs" data-testid="ask-modes-dossier">
              <p className="font-semibold">{t.dossier}</p>
              <p className="whitespace-pre-wrap">{String(dossier.summary ?? dossier.text ?? '')}</p>
              {Array.isArray(dossier.contradictions) && dossier.contradictions.length > 0 && (
                <p data-testid="ask-modes-contradictions">{t.contradictions}: {(dossier.contradictions as unknown[]).map(String).join(' · ')}</p>
              )}
              {Array.isArray(dossier.limits) && dossier.limits.length > 0 && (
                <p data-testid="ask-modes-limits">{t.limits}: {(dossier.limits as unknown[]).map(String).join(' · ')}</p>
              )}
              {Array.isArray(dossier.sources) && (
                <p className="text-mute">{t.sources}: {(dossier.sources as Json[]).map((s) => String(s.display ?? s.entity ?? '')).join(' · ')}</p>
              )}
            </div>
          )}
        </div>
      )}

      {mode === 'compare' && (
        <div className="space-y-1" data-testid="ask-mode-panel-compare">
          <textarea className="input w-full" rows={4} data-testid="ask-modes-compare-items" placeholder={t.itemsHint}
            value={itemsText} onChange={(e) => setItemsText(e.target.value)} />
          <div className="flex gap-1">
            <button type="button" className="btn btn-sm btn-accent" data-testid="ask-modes-compare-run" disabled={ext.isPending}
              onClick={() => run({ action: 'compare', items: parseCompareItems(itemsText) })}>{t.compare}</button>
            <button type="button" className="btn btn-sm" data-testid="ask-modes-compare-export" disabled={ext.isPending}
              onClick={() => run({ action: 'compare', op: 'export', items: parseCompareItems(itemsText) })}>{t.exportMd}</button>
          </div>
          {rows.length > 0 && (
            <div className="overflow-x-auto" data-testid="ask-modes-compare-table">
              <dl className="w-full text-xs">
                {rows.map((r, i) => (
                  <div key={i} className="flex gap-2"><dt className="font-semibold">{String(r.field ?? r.label ?? '')}</dt>
                    <dd>{JSON.stringify(r.values ?? r.delta ?? r)}</dd></div>
                ))}
              </dl>
            </div>
          )}
          {typeof out?.export_markdown === 'string' && (
            <pre className="card overflow-x-auto p-2 text-xs" data-testid="ask-modes-compare-markdown">{out.export_markdown}</pre>
          )}
          {out && rows.length === 0 && typeof out.export_markdown !== 'string' && (
            <pre className="card overflow-x-auto p-2 text-xs" data-testid="ask-modes-compare-raw">{JSON.stringify(out, null, 2)}</pre>
          )}
        </div>
      )}

      {mode === 'saved' && (
        <div className="space-y-1" data-testid="ask-mode-panel-saved">
          <input className="input w-full" data-testid="ask-modes-grantees" placeholder={t.grantees}
            value={grantees} onChange={(e) => setGrantees(e.target.value)} />
          <button type="button" className="btn btn-sm btn-accent" data-testid="ask-modes-saved-list" disabled={ext.isPending}
            onClick={() => run({ action: 'save_share', op: 'list' })}>{t.list}</button>
          {chats.length === 0 && out && <p className="text-xs text-mute" data-testid="ask-modes-saved-empty">{t.empty}</p>}
          {chats.map((c) => {
            const id = String(c.id ?? '');
            const ids = grantees.split(',').map((s) => s.trim()).filter(Boolean);
            return (
              <div key={id} className="card space-y-1 p-2 text-xs" data-testid={`ask-modes-saved-${id}`}>
                <p className="font-semibold">{String(c.title ?? c.question ?? id)}</p>
                <div className="flex flex-wrap gap-1">
                  <button type="button" className="btn btn-sm" data-testid={`ask-modes-open-${id}`} disabled={ext.isPending}
                    onClick={() => run({ action: 'save_share', op: 'open', chat_id: id })}>{t.open}</button>
                  <button type="button" className="btn btn-sm" data-testid={`ask-modes-bookmark-${id}`} disabled={ext.isPending}
                    onClick={() => run({ action: 'save_share', op: 'bookmark', chat_id: id, bookmarked: c.bookmarked !== true })}>{t.bookmark}</button>
                  <button type="button" className="btn btn-sm" data-testid={`ask-modes-share-${id}`} disabled={ext.isPending || ids.length === 0}
                    onClick={() => run({ action: 'save_share', op: 'share', chat_id: id, grantee_user_ids: ids })}>{t.share}</button>
                  <button type="button" className="btn btn-sm" data-testid={`ask-modes-revoke-${id}`} disabled={ext.isPending}
                    onClick={() => run({ action: 'save_share', op: 'revoke', chat_id: id })}>{t.revoke}</button>
                </div>
              </div>
            );
          })}
          {out?.chat != null && (
            <pre className="card overflow-x-auto p-2 text-xs" data-testid="ask-modes-opened">{JSON.stringify(out.chat, null, 2)}</pre>
          )}
        </div>
      )}

      {error && <p role="alert" className="text-xs text-lateInk" data-testid="ask-modes-error">{error}</p>}
    </section>
  );
}
