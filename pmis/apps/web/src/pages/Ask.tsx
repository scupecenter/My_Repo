import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAskShared, type AskContext } from '@/api/ask';
import { AskExperience } from '@/components/AskExperience';
import { useAskGate } from '@/components/AskPanel';
import { AskModesPanel } from '@/components/AskModesPanel';
import {
  aggregateAskUsage, askLoadPlan, askMotion, askNotificationRoute, floatingAskVerdict,
  localAskSuggestions, registerAskComposition,
} from '@/lib/askQuickAccess';

/**
 * The full Ask page (9939): the same one Ask experience as the header panel,
 * command palette, Connect and mobile bottom sheet, with room for long
 * multi-turn conversations. Context arrives visibly through the URL
 * (?q=&surface=&screen=&kind=&id=&label=) and grants nothing by itself.
 * /ask/shared/:token renders a shared saved chat (external share off by
 * default server-side). The page itself shares the ONE Ask gate
 * (useAskGate) with every Ask entry: while ask.features is off, the Ask
 * module is absent, visibility show is false, this surface is excluded, or
 * the caller lacks the `ai` view role permission inside their membership
 * scope, no Ask experience is rendered. A shared-token link stays governed
 * by the server's share settings, so sharing keeps working as configured.
 */
export function Ask() {
  const { t } = useTranslation();
  const { token } = useParams();
  const [params] = useSearchParams();
  const shared = useAskShared(token);
  const askGate = useAskGate();
  if (token) {
    const chat = shared.data as { title?: string; question?: string; answer?: string } | undefined;
    return (
      <section className="mx-auto mt-8 max-w-2xl space-y-3" data-testid="page-ask-shared">
        <h1 className="flex items-center gap-2 text-lg font-bold"><Sparkles size={18} aria-hidden />{t('ask.title')}</h1>
        {shared.isPending && <p className="text-sm text-mute">{t('ask.waiting')}</p>}
        {shared.isError && <p role="alert" className="text-sm text-lateInk" data-testid="ask-shared-error">{t('ask.shared_unavailable')}</p>}
        {chat && (
          <div className="card space-y-2 p-4">
            {chat.title && <h2 className="font-semibold">{chat.title}</h2>}
            {chat.question && <p className="text-sm" data-testid="ask-shared-question">{chat.question}</p>}
            {chat.answer && <p className="whitespace-pre-wrap text-sm" data-testid="ask-shared-answer">{chat.answer}</p>}
          </div>
        )}
      </section>
    );
  }
  if (!askGate.visible) {
    return (
      <section className="mx-auto mt-8 max-w-2xl space-y-3" data-testid="page-ask-off">
        <h1 className="flex items-center gap-2 text-lg font-bold"><Sparkles size={18} aria-hidden />{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
        <p className="text-sm">{t('ask.off')}</p>
      </section>
    );
  }
  const kind = params.get('kind');
  const id = params.get('id');
  const context: AskContext = {
    surface: params.get('surface') ?? 'web',
    screen: params.get('screen') ?? '/ask',
    ...(kind && id ? { entity: { kind, id, label: params.get('label') ?? undefined } } : {}),
  };
  const quick = {
    route: askNotificationRoute({ kind: 'result', context: {
      centre: context.surface, screen: context.screen, sessionId: 'ask-page' } }),
    floating: floatingAskVerdict({ surface: 'wide_web', hasPrimaryFloatingAction: false,
      hasBottomNavAsk: false, isEditingFormOrMap: false, floatingAllowedBySettings: true,
      keyboardOpen: false, dialogOpen: false, scrollingDown: false }),
    motion: askMotion({ systemPrefersReducedMotion:
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      appReducedMotion: false }),
    suggestions: localAskSuggestions([
      { id: 'summary', label: t('ask.subtitle'), requiredPermission: null },
    ], []),
    loadPlan: askLoadPlan(),
    usage: aggregateAskUsage([{ type: 'open', surface: context.surface }]),
    composition: registerAskComposition({ version: 1, parallelSection: false }),
  };
  return (
    <section className="mx-auto mt-8 max-w-2xl space-y-4" data-testid="page-ask"
      data-ask-quick={JSON.stringify(quick)}>
      <div>
        <h1 className="flex items-center gap-2 text-lg font-bold"><Sparkles size={18} aria-hidden />{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
      </div>
      <div className="card p-4">
        <AskExperience context={context} initialQuestion={params.get('q') ?? undefined} />
      </div>
      <AskModesPanel />
      {quick.suggestions.length > 0 && (
        <ul data-testid="ask-local-suggestions">
          {quick.suggestions.map((s) => <li key={s.id}>{s.label}</li>)}
        </ul>
      )}
    </section>
  );
}
