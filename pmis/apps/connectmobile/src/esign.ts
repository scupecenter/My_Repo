/**
 * Connect Mobile e-signature surface (packages 24 + 48).
 *
 * This is the mobile surface of the one e-signature connector, not a
 * second one: envelopes live on the server doors under
 * `/integrations/esign`, the provider (DocuSign, Dropbox Sign, Adobe
 * Acrobat Sign or generic) and its sealed secret are configured only in
 * Settings -> Integrations & Connectors, and the connector is OFF until
 * a System Admin activates it there after a successful connection test.
 * The mobile surface only lists envelopes, opens the provider signing
 * URLs for a sent Adobe envelope, and shows delivery state; it never
 * holds a secret, never sends, voids or configures anything, and every
 * read is re-authorized on the server under the caller's own grants.
 */

export const ESIGN_ENDPOINTS = {
  envelopes: '/integrations/esign/envelopes',
  envelope: (id: string) => `/integrations/esign/envelopes/${encodeURIComponent(id)}`,
  signingUrls: (id: string) =>
    `/integrations/esign/envelopes/${encodeURIComponent(id)}/signing-urls`,
  delivery: '/integrations/esign/delivery',
} as const;

/** Deep-link route of the e-signature screen in the shell. */
export const ESIGN_ROUTE_ID = 'esign';

export const ESIGN_PROVIDERS = ['docusign', 'dropbox_sign', 'adobe_sign', 'generic'] as const;
export type EsignProvider = (typeof ESIGN_PROVIDERS)[number];

export const ESIGN_LABELS = {
  en: {
    title: 'E-signature',
    adobe: 'Adobe Acrobat Sign',
    off: 'E-signature is off. A System Admin enables it in Settings first.',
    empty: 'No signature envelopes yet.',
    sign: 'Open signing page',
  },
  ar: {
    title: 'التوقيع الإلكتروني',
    adobe: 'Adobe Acrobat Sign',
    off: 'التوقيع الإلكتروني متوقف. يفعّله مسؤول النظام من الإعدادات أولًا.',
    empty: 'لا مغلفات توقيع بعد.',
    sign: 'افتح صفحة التوقيع',
  },
} as const;

export interface EsignEnvelopeSummary {
  id: string;
  provider: string;
  subject: string;
  status: string;
  signerCount: number;
  signedCount: number;
  landingStatus: string | null;
  createdAt: string | null;
}

/** Normalise one server envelope row; unknown fields never leak through. */
export function esignEnvelopeSummary(row: Record<string, unknown>): EsignEnvelopeSummary {
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  return {
    id: str(row.id),
    provider: str(row.provider),
    subject: str(row.subject),
    status: str(row.status),
    signerCount: num(row.signer_count),
    signedCount: num(row.signed_count),
    landingStatus: typeof row.landing_status === 'string' ? row.landing_status : null,
    createdAt: typeof row.created_at === 'string' ? row.created_at : null,
  };
}

/**
 * Paged list query: limit/offset walk the whole envelope table, so the
 * mobile list has no fixed 100-row ceiling. Page size is bounded per
 * request only; the caller advances offset until a short page returns.
 */
export function esignPageQuery(limit: number, offset: number): string {
  const l = Math.min(Math.max(Math.trunc(limit) || 50, 1), 1000);
  const o = Math.max(Math.trunc(offset) || 0, 0);
  return `?limit=${l}&offset=${o}`;
}

/** Signing URLs exist only for a sent Adobe envelope (native feature). */
export function esignSigningAvailable(env: EsignEnvelopeSummary): boolean {
  return env.provider === 'adobe_sign'
    && (env.status === 'sent' || env.status === 'in_progress');
}

/** Terminal envelopes never reopen on mobile either. */
export function esignTerminal(status: string): boolean {
  return ['completed', 'declined', 'expired', 'voided'].includes(status);
}
