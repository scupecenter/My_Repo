import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AiWriteTab } from './AiWriteTab';
import { AiActionsTab } from './AiActionsTab';
import { AiVisualTab } from './AiVisualTab';
import { useAiDataQuality, useAiDocReading, useAiDraftText, useAiSearch, useAiState, useAiSummarize, type AiAnswer } from '@/api/ai';
import { useSites } from '@/api/sites';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const EMPTY_FILTERS = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' };
const TABS = ['draft', 'summarize', 'search', 'quality', 'doc', 'visual', 'write', 'actions'] as const;
type Tab = (typeof TABS)[number];

/**
 * The AI screen (contract 0.15.1661, citations spec): one tab per feature. Every answer shows the records it used; the
 * model only reads what the caller may already see and never changes or approves anything by itself. While AI is off in
 * Settings the page says so and runs nothing.
 */
export function AiPage() {
  const { t } = useTranslation();
  const state = useAiState();
  const [tab, setTab] = useState<Tab>('draft');
  return (
    <main className="space-y-4 p-4" data-testid="ai-page">
      <h1 className="text-xl font-bold">{t('ai.title')}</h1>
      <div className="flex gap-2" role="tablist">
        {TABS.map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} data-testid={`ai-tab-${k}`} className="btn" onClick={() => setTab(k)}>{k === 'write' ? t('aiwrite.tab') : k === 'actions' ? t('aiactions.tab') : t(`ai.tab.${k}`)}</button>
          <button type="button" key={k} role="tab" aria-selected={tab === k} data-testid={`ai-tab-${k}`} className="btn" onClick={() => setTab(k)}>{k === 'write' ? t('aiwrite.tab') : t(`ai.tab.${k}`)}</button>
        ))}
      </div>
      <QueryFallback queries={[state]} />
      {state.data && !state.data.enabled && <p className="card p-3 text-sm" data-testid="ai-off">{t('ai.off')}</p>}
      {state.data?.enabled && tab === 'draft' && <DraftTab />}
      {state.data?.enabled && tab === 'summarize' && <SummarizeTab />}
      {state.data?.enabled && tab === 'search' && <SearchTab />}
      {state.data?.enabled && tab === 'quality' && <QualityTab />}
      {state.data?.enabled && tab === 'doc' && <DocTab />}
      {state.data?.enabled && tab === 'visual' && <AiVisualTab />}
      {state.data?.enabled && tab === 'write' && <AiWriteTab />}
      {state.data?.enabled && tab === 'actions' && <AiActionsTab />}
    </main>
  );
}

/** The site search and pick list both site tabs share. */
function SitePicker({ siteId, onPick }: { siteId: string; onPick: (id: string, label: string) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const sites = useSites({ ...EMPTY_FILTERS, q });
  return (
    <>
      <input className="input w-full" data-testid="ai-site-search" placeholder={t('ai.site_search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="divide-y text-sm" data-testid="ai-sites">
        {(sites.data?.pages[0]?.items ?? []).slice(0, 10).map((s) => (
          <li key={s.id}>
            <button type="button" className={`w-full p-2 text-start ${siteId === s.id ? 'font-bold' : ''}`} data-testid={`ai-site-${s.id}`}
              onClick={() => onPick(s.id, `${s.site_code} ${s.name}`)}>
              {s.site_code} {s.name}
            </button>
          </li>
        ))}
        {sites.data && !sites.data.pages[0]?.items.length && <li className="p-2 text-mute">{t('ai.empty_sites')}</li>}
      </ul>
    </>
  );
}

/** The answer card: the text and the records it used, one click to open each. */
function AnswerCard({ answer, testid }: { answer: AiAnswer; testid: string }) {
  const { t } = useTranslation();
  return (
    <div className="card space-y-2 p-3" data-testid={testid}>
      <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
      <div className="flex flex-wrap gap-2" data-testid={`${testid}-sources`}>
        <span className="text-xs text-mute">{t('ai.sources')}</span>
        {answer.sources.map((s, i) => (
          <Link key={`${s.entity}-${s.id}`} className="text-xs underline" data-testid={`${testid}-source-${i}`} to={s.entity === 'site' ? `/sites/${s.id}` : '#'}>{s.display}</Link>
        ))}
      </div>
    </div>
  );
}

/** Draft: pick a site, give an instruction, get a draft whose sources link to the site. */
function DraftTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [siteId, setSiteId] = useState('');
  const [siteLabel, setSiteLabel] = useState('');
  const [instruction, setInstruction] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiDraftText();
  return (
    <section className="card space-y-3 p-3" data-testid="ai-draft">
      <SitePicker siteId={siteId} onPick={(id, label) => { setSiteId(id); setSiteLabel(label); setAnswer(null); }} />
      {siteId && <p className="text-sm" data-testid="ai-draft-picked">{siteLabel}</p>}
      <textarea className="input w-full" rows={2} data-testid="ai-draft-instruction" placeholder={t('ai.draft.instruction')} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
      <button type="button" className="btn" data-testid="ai-draft-run" disabled={!siteId || run.isPending}
        onClick={() => run.mutate({ site_id: siteId, instruction: instruction || undefined }, {
          onSuccess: setAnswer,
          onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
        })}>{t('ai.draft.run')}</button>
      {answer && <AnswerCard answer={answer} testid="ai-draft-answer" />}
    </section>
  );
}

/** Summarize: pick a site, get the summary of its task status; sources link to the site. */
function SummarizeTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [siteId, setSiteId] = useState('');
  const [siteLabel, setSiteLabel] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiSummarize();
  return (
    <section className="card space-y-3 p-3" data-testid="ai-summarize">
      <SitePicker siteId={siteId} onPick={(id, label) => { setSiteId(id); setSiteLabel(label); setAnswer(null); }} />
      {siteId && <p className="text-sm" data-testid="ai-summarize-picked">{siteLabel}</p>}
      <button type="button" className="btn" data-testid="ai-summarize-run" disabled={!siteId || run.isPending}
        onClick={() => run.mutate({ site_id: siteId }, {
          onSuccess: setAnswer,
          onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
        })}>{t('ai.summarize.run')}</button>
      {answer && <AnswerCard answer={answer} testid="ai-summarize-answer" />}
    </section>
  );
}

/** Search: ask in plain words; the answer is the filter the question mapped to, the match count and a cited sample. */
function SearchTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiSearch();
  return (
    <section className="card space-y-3 p-3" data-testid="ai-search">
      <input className="input w-full" data-testid="ai-search-question" placeholder={t('ai.search.question')} value={question} onChange={(e) => setQuestion(e.target.value)} />
      <button type="button" className="btn" data-testid="ai-search-run" disabled={!question.trim() || run.isPending}
        onClick={() => run.mutate({ question: question.trim() }, {
          onSuccess: setAnswer,
          onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
        })}>{t('ai.search.run')}</button>
      {answer && <AnswerCard answer={answer} testid="ai-search-answer" />}
    </section>
  );
}

/** Data quality: one click reviews the visible sites for duplicates and missing fields; the findings cite the sites. */
function QualityTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiDataQuality();
  return (
    <section className="card space-y-3 p-3" data-testid="ai-quality">
      <p className="text-sm text-mute">{t('ai.quality.note')}</p>
      <button type="button" className="btn" data-testid="ai-quality-run" disabled={run.isPending}
        onClick={() => run.mutate({ scope: 'sites' }, {
          onSuccess: setAnswer,
          onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
        })}>{t('ai.quality.run')}</button>
      {answer && <AnswerCard answer={answer} testid="ai-quality-answer" />}
    </section>
  );
}

/** Document reading: pick one photo of a note or label; the model reads its fields; the upload is the source. */
function DocTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [file, setFile] = useState<{ filename: string; mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; content_base64: string } | null>(null);
  const [instruction, setInstruction] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiDocReading();
  const onFile = (f: File | undefined) => {
    if (!f) return;
    const mime = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(f.type) ? (f.type as 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf') : null;
    if (!mime) { toast(t('ai.doc.bad_type'), 'err'); return; }
    if (f.size > 10 * 1024 * 1024) { toast(t('ai.doc.too_big'), 'err'); return; }
    const rd = new FileReader();
    rd.onload = () => setFile({ filename: f.name, mime, content_base64: String(rd.result).split(',')[1] ?? '' });
    rd.readAsDataURL(f);
  };
  return (
    <section className="card space-y-3 p-3" data-testid="ai-doc">
      <p className="text-sm text-mute">{t('ai.doc.note')}</p>
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" data-testid="ai-doc-file" onChange={(e) => onFile(e.target.files?.[0])} />
      {file && <p className="text-sm" data-testid="ai-doc-picked">{file.filename}</p>}
      <textarea className="input w-full" rows={2} data-testid="ai-doc-instruction" placeholder={t('ai.doc.instruction')} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
      <button type="button" className="btn" data-testid="ai-doc-run" disabled={!file || run.isPending}
        onClick={() => file && run.mutate({ ...file, instruction: instruction || undefined }, {
          onSuccess: setAnswer,
          onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
        })}>{t('ai.doc.run')}</button>
      {answer && <AnswerCard answer={answer} testid="ai-doc-answer" />}
    </section>
  );
}
