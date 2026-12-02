import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export interface LinkRef { target: 'site' | 'task' | 'record'; register_key?: string | null; number_field?: string | null }
export interface LinkLabel { label: string; href: string }

/** LNK-20 (contract 0.15.4580): the label and page of a link custom field value. null = gone, or the caller may not read it. */
export const useCustomLinkLabel = (ref: LinkRef | undefined, id: string | null) =>
  useQuery({
    queryKey: ['custom-link-label', ref?.target, ref?.register_key, id],
    enabled: !!ref?.target && !!id,
    queryFn: async () => (await api.get<{ link: LinkLabel | null }>('/custom-links/label', { query: { target: ref!.target, register_key: ref!.register_key ?? undefined, id: id! } })).link,
  });

/** Find a target by Site ID, SITE:TASK or record number (an id is accepted as it is). */
export const findCustomLink = async (ref: LinkRef, text: string) =>
  (await api.get<{ link: (LinkLabel & { id: string }) | null }>('/custom-links/find', { query: { target: ref.target, register_key: ref.register_key ?? undefined, number_field: ref.number_field ?? undefined, text } })).link;
