import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { registerFieldSender, type Sender } from '@/lib/fieldSync';
import type { FieldAction } from '@/lib/fieldOutbox';
import { api, type ApiError } from './client';
import type { FieldForms, FieldFormSubmission } from './types';

/** 0.15.1660 (migration 1660): the field form kinds (Settings > Screens > Field forms), and the filled forms of a site. */
export const useFieldForms = () => useQuery({ queryKey: ['field-forms'], queryFn: () => api.get<FieldForms>('/settings/field-forms') });
export const useSiteFieldForms = (siteId: string | null | undefined) => useQuery({
  queryKey: ['field-forms-site', siteId], enabled: !!siteId, retry: false,
  queryFn: async () => (await api.get<{ items: FieldFormSubmission[] }>(`/sites/${siteId}/field-forms`)).items,
});
export const useSetFieldForms = () => {
  const qc = useQueryClient();
  return useMutation<FieldForms, ApiError, { version: number; forms: FieldForms['forms']; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/field-forms', { version, body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['field-forms'] }); },
  });
};

/** The body of a queued form (plain JSON, kept on the device until it is sent; the signature is dropped once the server has it). */
export interface FieldFormPayload { siteId: string; formCode: string; answers: Record<string, unknown>; signature: string | null; signerName: string | null; photos?: Record<string, string> }
export const FIELD_FORM_KIND = 'form_submit';
export const formPayloadOf = (a: Pick<FieldAction, 'payload'>): FieldFormPayload | null => {
  const p = a.payload as Partial<FieldFormPayload> | undefined;
  return p && p.siteId && p.formCode ? { siteId: p.siteId, formCode: p.formCode, answers: p.answers ?? {}, signature: p.signature ?? null, signerName: p.signerName ?? null, photos: p.photos } : null;
};
/** Sends one queued form with the action id as client_id and Idempotency-Key: a replay after a lost answer returns the first row. Errors go to the shared mapping of the outbox. */
export const sendFieldForm: Sender = async (a) => {
  const p = formPayloadOf(a);
  if (!p) return { kind: 'skip', note: 'no form' };
  await api.post(`/sites/${p.siteId}/field-forms`, { body: { client_id: a.id, form_code: p.formCode, answers: p.answers, signature: p.signature, signer_name: p.signerName, photos: p.photos ?? {}, captured_at: a.capturedAt ?? a.createdAt }, idempotencyKey: a.id });
  return { kind: 'ok' };
};
/** Registers the sender of the form kind with the Field outbox (called where the Field screen loads). */
export const registerFieldFormSender = (): void => registerFieldSender(FIELD_FORM_KIND, sendFieldForm);
