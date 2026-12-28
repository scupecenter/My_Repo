import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  ESIGN_ENDPOINTS, ESIGN_LABELS, ESIGN_PROVIDERS, esignEnvelopeSummary,
  esignPageQuery, esignSigningAvailable, esignTerminal,
  type EsignEnvelopeSummary, type EsignProvider,
} from '../../../../connectmobile/src/esign';

/**
 * Connect Mobile e-signature surface, rendered by the Capacitor app
 * (this web app packaged for iOS/Android) inside the e-signature
 * integration section: envelopes are listed through the mobile
 * surface's endpoints/paging/summary rules, signing URLs open only for
 * a sent Adobe envelope, and delivery state is read from its door.
 * The surface never holds a secret and never sends or voids anything.
 */
const PAGE = 50;

interface EnvelopePage { items: EsignEnvelopeSummary[]; total: number }

function providerLabel(provider: string, ar: boolean): string {
  const known = (ESIGN_PROVIDERS as readonly string[]).includes(provider)
    ? (provider as EsignProvider) : null;
  if (known === 'adobe_sign') return ar ? ESIGN_LABELS.ar.adobe : ESIGN_LABELS.en.adobe;
  return provider;
}

export function EsignMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const labels = ar ? ESIGN_LABELS.ar : ESIGN_LABELS.en;
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const q = useQuery<EnvelopePage>({
    queryKey: ['esign-mobile-envelopes', offset],
    queryFn: async () => {
      const data = await api.get<{ items?: Record<string, unknown>[]; total?: number }>(
        `${ESIGN_ENDPOINTS.envelopes}${esignPageQuery(PAGE, offset)}`);
      return {
        items: (data.items ?? []).map((row) => esignEnvelopeSummary(row)),
        total: typeof data.total === 'number' ? data.total : (data.items ?? []).length,
      };
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const page = q.data;

  const openSigning = async (env: EsignEnvelopeSummary) => {
    const data = await api.get<{ urls?: { url?: string }[]; signing_urls?: { url?: string }[] }>(
      ESIGN_ENDPOINTS.signingUrls(env.id));
    const url = (data.urls ?? data.signing_urls ?? []).find((u) => typeof u.url === 'string')?.url;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
    else setDetail(labels.empty);
  };
  const showEnvelope = async (env: EsignEnvelopeSummary) => {
    const data = await api.get<Record<string, unknown>>(ESIGN_ENDPOINTS.envelope(env.id));
    const summary = esignEnvelopeSummary(data);
    setDetail(`${summary.subject} · ${summary.status} · ${summary.signedCount}/${summary.signerCount}`);
  };
  const showDelivery = async () => {
    const data = await api.get<{ items?: unknown[]; total?: number }>(
      `${ESIGN_ENDPOINTS.delivery}${esignPageQuery(PAGE, 0)}`);
    const total = typeof data.total === 'number' ? data.total : (data.items ?? []).length;
    setDetail(`${ar ? 'التسليم' : 'Delivery'}: ${total}`);
  };

  return (
    <div className="mt-3 space-y-2 rounded border border-border p-3" data-testid="esign-mobile-panel">
      <h4 className="text-sm font-semibold">{labels.title} · {ar ? 'على الهاتف' : 'on mobile'}</h4>
      <p className="text-xs text-mute" dir="ltr">{ESIGN_PROVIDERS.join(', ')}</p>
      {q.isError && <p role="alert" className="text-sm text-danger">{labels.off}</p>}
      {page && page.items.length === 0 && <p className="text-sm text-mute">{labels.empty}</p>}
      <ul className="space-y-1">
        {(page?.items ?? []).map((env) => (
          <li key={env.id} className="flex flex-wrap items-center gap-2 text-sm"
            data-testid={`esign-mobile-envelope-${env.id}`}>
            <button type="button" className="btn" onClick={() => void showEnvelope(env)}>
              {env.subject || env.id}
            </button>
            <span className="text-mute">
              {providerLabel(env.provider, ar)} · {env.status} · {env.signedCount}/{env.signerCount}
              {esignTerminal(env.status) && <> · {ar ? 'منتهٍ' : 'terminal'}</>}
              {env.landingStatus && <> · {env.landingStatus}</>}
            </span>
            {esignSigningAvailable(env) && (
              <button type="button" className="btn" data-testid={`esign-mobile-sign-${env.id}`}
                onClick={() => void openSigning(env)}>
                {labels.sign}
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {offset > 0 && (
          <button type="button" className="btn" onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            {ar ? 'السابق' : 'Previous'}
          </button>
        )}
        {page && offset + page.items.length < page.total && (
          <button type="button" className="btn" data-testid="esign-mobile-more"
            onClick={() => setOffset(offset + PAGE)}>
            {ar ? 'المزيد' : 'Load more'} ({offset + page.items.length}/{page.total})
          </button>
        )}
        <button type="button" className="btn" data-testid="esign-mobile-delivery"
          onClick={() => void showDelivery()}>
          {ar ? 'حالة التسليم' : 'Delivery state'}
        </button>
      </div>
      {detail && <p className="text-sm text-mute" role="status">{detail}</p>}
    </div>
  );
}
