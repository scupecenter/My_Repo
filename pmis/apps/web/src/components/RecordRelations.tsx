import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAddRecordRelation, useRecordRelations, useRemoveRecordRelation, type RelationType } from '@/api/p4c';
import { useRegisterDefs } from '@/api/registers';
import { relationLabel, useRelationTypes } from '@/api/relationTypes';
import { errText } from '@/components/FormDialog';

/**
 * I-3 stage 1 (contract 0.15.4996): the typed relations of a record (blocks, duplicates, relates), both directions. A relation informs only; it changes no
 * record. Adding and removing need the edit right on this record (the server decides); the other record is named by its Entity ID (copy it from the other record).
 */
export function RecordRelations({ registerKey, entityId, canEdit }: { registerKey: string; entityId: string; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useRecordRelations(registerKey, entityId), defs = useRegisterDefs(), types = useRelationTypes();
  const add = useAddRecordRelation(registerKey, entityId), del = useRemoveRecordRelation(registerKey, entityId);
  const [type, setType] = useState<RelationType>('blocks');
  const [reg, setReg] = useState(registerKey);
  const [target, setTarget] = useState('');
  const ar = i18n.language.startsWith('ar');
  const name = (key: string) => { const d = (defs.data ?? []).find((x) => x.register_key === key); return (ar && d?.name_ar) || d?.name_en || key; };
  const items = q.data ?? [];
  if (q.isError || (items.length === 0 && !canEdit)) return null;
  const label = (r: (typeof items)[number]) => relationLabel(types.data?.types, r.relation_type, r.direction as 'to' | 'from', ar);
  return (
    <section aria-labelledby="rs-relations" data-testid="reg-section-relations" className="space-y-2">
      <h3 id="rs-relations" className="font-semibold">{t('relations.title')}</h3>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="rel-none">{t('relations.none')}</p> : (
        <ul className="space-y-1 text-sm" data-testid="rel-list">
          {items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2" data-testid={`rel-${r.id}`}>
              <span className="chip">{label(r)}</span>
              <Link className="underline" to={`/registers/${r.register_key}?record=${r.record_id}`}>{name(r.register_key)}{r.site_code ? ` (${r.site_code})` : ''}</Link>
              {canEdit && r.direction === 'to' && <button type="button" className="btn btn-ghost text-xs" data-testid={`rel-remove-${r.id}`} disabled={del.isPending} onClick={() => del.mutate(r.id)}>{t('relations.remove')}</button>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 text-sm" data-testid="rel-add">
          <select className="input w-auto" aria-label={t('relations.type')} data-testid="rel-type" value={type} onChange={(e) => setType(e.target.value as RelationType)}>
            {(types.data?.types ?? []).filter((x) => x.active).map((x) => <option key={x.key} value={x.key}>{ar ? x.label_ar : x.label_en}</option>)}
          </select>
          <select className="input w-auto" aria-label={t('relations.register')} data-testid="rel-register" value={reg} onChange={(e) => setReg(e.target.value)}>
            {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{name(d.register_key)}</option>)}
          </select>
          <input className="input w-72" dir="ltr" aria-label={t('relations.entity')} placeholder={t('relations.entity')} data-testid="rel-entity" value={target} onChange={(e) => setTarget(e.target.value.trim())} />
          <button type="button" className="btn" data-testid="rel-go" disabled={add.isPending || !target}
            onClick={() => add.mutate({ to_register_key: reg, to_entity_id: target, relation_type: type }, { onSuccess: () => setTarget('') })}>{t('relations.add')}</button>
          {add.isError && <p role="alert" className="w-full text-xs text-lateInk" data-testid="rel-error">{errText(add.error, t)}</p>}
        </div>
      )}
    </section>
  );
}
