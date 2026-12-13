import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAskShared, type AskContext } from '@/api/ask';
import { AskExperience } from '@/components/AskExperience';

/**
 * The full Ask page (9939): the same one Ask experience as the header panel,
 * command palette, Connect and mobile bottom sheet, with room for long
 * multi-turn conversations. Context arrives visibly through the URL
 * (?q=&surface=&screen=&kind=&id=&label=) and grants nothing by itself.
 * /ask/shared/:token renders a shared saved chat (external share off by
 * default server-side).
 */
export function Ask() {
  const { t } = useTranslation();
  const { token } = useParams();
  const [params] = useSearchParams();
  const shared = useAskShared(token);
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
  const kind = params.get('kind');
  const id = params.get('id');
  const context: AskContext = {
    surface: params.get('surface') ?? 'web',
    screen: params.get('screen') ?? '/ask',
    ...(kind && id ? { entity: { kind, id, label: params.get('label') ?? undefined } } : {}),
  };
  return (
    <section className="mx-auto mt-8 max-w-2xl space-y-4" data-testid="page-ask">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-bold"><Sparkles size={18} aria-hidden />{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
      </div>
      <div className="card p-4">
        <AskExperience context={context} initialQuestion={params.get('q') ?? undefined} />
      </div>
    </section>
  );
}
