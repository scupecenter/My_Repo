import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/**
 * Contract 0.15.264/0.15.267: the custom field definitions (GET/POST/PATCH /custom-fields). The values live in the record's own `custom` JSONB;
 * a write is an audited door (`admin_save_field`) with a reason, and deactivation also passes the step-up (the client resumes the request after it).
 * A change regenerates the affected templates, so the template catalogue is refreshed together with the field list.
 */
type S = components['schemas'];
export type CustomField = S['CustomFieldDefinition'];
export type CustomFieldInput = S['CustomFieldInput'];
export type CustomFieldPatch = S['CustomFieldPatch'];
export type CustomFieldEntity = S['CustomFieldEntity'];
export type CustomFieldType = NonNullable<CustomFieldInput['data_type']>;
export type CustomListValue = NonNullable<CustomFieldInput['list_values']>[number];

/** The entity types Settings > Workflow > Fields manages. Sites have the Master columns door and registers the register columns door. */
export const FIELD_ENTITIES = ['task', 'milestone', 'gate'] as const satisfies readonly CustomFieldEntity[];
export type FieldEntity = (typeof FIELD_ENTITIES)[number];

export const FIELD_TYPES: readonly CustomFieldType[] = ['text', 'number', 'date', 'list', 'multi_list', 'yes_no', 'user', 'external_party', 'file'];

const K = (entity: string) => ['custom-fields', entity] as const;

export const useCustomFields = (entity: FieldEntity, opts: { taskCode?: string; includeInactive?: boolean } = {}) =>
  useQuery({
    queryKey: [...K(entity), opts.taskCode ?? '', opts.includeInactive === true],
    retry: false,
    queryFn: () =>
      api
        .get<{ items: CustomField[] }>('/custom-fields', {
          query: {
            entity_type: entity,
            ...(opts.taskCode ? { task_code: opts.taskCode } : {}),
            ...(opts.includeInactive ? { include_inactive: true } : {}),
          },
        })
        .then((r) => r.items),
  });

function useSettle(_entity: FieldEntity) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['custom-fields'] });
    void qc.invalidateQueries({ queryKey: ['templates'] });
    void qc.invalidateQueries({ queryKey: ['task-definitions'] });
  };
}

export function useCreateField(entity: FieldEntity) {
  const settle = useSettle(entity);
  return useMutation<CustomField, ApiError, CustomFieldInput>({ mutationFn: (body) => api.post('/custom-fields', { body }), onSettled: settle });
}

/** `version` is the field's version as read (sent as If-Match). */
export function useUpdateField(entity: FieldEntity) {
  const settle = useSettle(entity);
  return useMutation<CustomField, ApiError, { id: string; version: number; patch: CustomFieldPatch }>({
    mutationFn: ({ id, version, patch }) => api.patch(`/custom-fields/${id}`, { version, body: patch }),
    onSettled: settle,
  });
}
