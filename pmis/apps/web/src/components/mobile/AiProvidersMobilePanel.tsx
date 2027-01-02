import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  mobileAiProviderLabel, mobileAiProviders, type MobileAiProvider,
} from '../../../../connectmobile/src/ai-providers';

/**
 * Connect Mobile AI providers surface, rendered by the Capacitor app
 * (this web app packaged for iOS/Android) inside AI settings: catalogue
 * labels in Arabic/English from the server mobile summary, shaped by the
 * mobile surface; no secret ever reaches the device.
 */
export function AiProvidersMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const q = useQuery<MobileAiProvider[]>({
    queryKey: ['ai-providers-mobile-summary'],
    queryFn: async () => mobileAiProviders(
      await api.get<{ providers?: MobileAiProvider[] }>('/settings/ai?view=providers-mobile')),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const providers = q.data ?? [];
  return (
    <section className="card space-y-2 p-4" data-testid="ai-providers-mobile-panel">
      <h3 className="font-bold">{ar ? 'مزودو الذكاء الاصطناعي على الهاتف' : 'AI providers on mobile'}</h3>
      {q.isError && (
        <p role="alert" className="text-sm text-danger">
          {ar ? 'تعذّرت قراءة كتالوج المزودين.' : 'The provider catalogue could not be read.'}
        </p>
      )}
      <ul className="space-y-1">
        {providers.map((p) => (
          <li key={p.key} className="flex flex-wrap gap-2 text-sm" data-testid={`ai-mobile-provider-${p.key}`}>
            <span className="font-semibold">{mobileAiProviderLabel(p, i18n.language)}</span>
            <span className="text-mute" dir="ltr">{p.operations.join(', ')}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
