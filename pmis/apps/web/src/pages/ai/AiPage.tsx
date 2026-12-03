import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAiDraftText, useAiState, type AiAnswer } from '@/api/ai';
import { useSites } from '@/api/sites';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const EMPTY_FILTERS = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' };

/**
 * The AI screen (contract 0.15.1661, citations spec): one tab per feature. Every answer shows the records it used; the
 * model only reads what the caller may already see and never changes or approves anything by itself. While AI is off in
 * Settings the page says so and runs nothing.
 */
export function AiPage() {
  const { t } = useTranslation();
  const state = useAiState();
  const [tab, setTab] = useState<'draft'>('draft');
  return (
    <main className="space-y-4 p-4" data-testid="ai-page">
      <h1 className="text-xl font-bold">{t('ai.title')}</h1>
      <div className="flex gap-2" role="tablist">
        <button role="tab" aria-selected={tab === 'draft'} data-testid="ai-tab-draft" className="btn" onClick={() => setTab('draft')}>{t('ai.tab.draft')}</button>
      </div>
      <QueryFallback queries={[state]} />
      {state.data && !state.data.enabled && <p className="card p-3 text-sm" data-testid="ai-off">{t('ai.off')}</p>}
      {state.data?.enabled && tab === 'draft' && <DraftTab />}
    </main>
  );
}

/** Draft: pick a site, give an instruction, get a draft whose sources link to the site. */
function DraftTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteLabel, setSiteLabel] = useState('');
  const [instruction, setInstruction] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const sites = useSites({ ...EMPTY_FILTERS, q });
  const run = useAiDraftText();
  return (
    <section className="card space-y-3 p-3" data-testid="ai-draft">
      <input className="input w-full" data-testid="ai-draft-search" aria-label={t('ai.draft.search')} placeholder={t('ai.draft.search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="divide-y text-sm" data-testid="ai-draft-sites">
        {(sites.data?.pages[0]?.items ?? []).slice(0, 10).map((s) => (
          <li key={s.id}>
            <button className={`w-full p-2 text-start ${siteId === s.id ? 'font-bold' : ''}`} data-testid={`ai-draft-site-${s.id}`}
              onClick={() => { setSiteId(s.id); setSiteLabel(`${s.site_code} ${s.name}`); }}>
              {s.site_code} {s.name}
            </button>
          </li>
        ))}
        {sites.data && !sites.data.pages[0]?.items.length && <li className="p-2 text-mute">{t('ai.empty_sites')}</li>}
      </ul>
      {siteId && <p className="text-sm" data-testid="ai-draft-picked">{siteLabel}</p>}
      <textarea className="input w-full" rows={2} data-testid="ai-draft-instruction" placeholder={t('ai.draft.instruction')} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
      <button className="btn" data-testid="ai-draft-run" disabled={!siteId || run.isPending}
        onClick={() => run.mutate({ site_id: siteId, instruction: instruction || undefined }, {
          onSuccess: setAnswer,
          onError: (e) => toast(e.problem.detail ?? e.problem.title, 'error'),
        })}>{t('ai.draft.run')}</button>
      {answer && (
        <div className="card space-y-2 p-3" data-testid="ai-draft-answer">
          <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
          <div className="flex flex-wrap gap-2" data-testid="ai-draft-sources">
            <span className="text-xs text-mute">{t('ai.sources')}</span>
            {answer.sources.map((s, i) => (
              <Link key={`${s.entity}-${s.id}`} className="text-xs underline" data-testid={`ai-draft-source-${i}`} to={s.entity === 'site' ? `/sites/${s.id}` : '#'}>{s.display}</Link>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
