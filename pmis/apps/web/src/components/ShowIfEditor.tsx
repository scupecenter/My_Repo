import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SHOW_IF_OPS, SHOW_IF_STATES, type ShowIfCondition, type ShowIfRule } from '@/lib/showIf';

type Col = { code: string; label_en: string; label_ar?: string | null };

/** The editor of a show-if rule (UX-4): conditions on other columns, the record states and the roles. An empty rule means "always shown". Display only. */
export function ShowIfEditor({ rule, onChange, columns, roles, self, noStates = false }: { /** a Site Master column or a site custom field has no record state */ noStates?: boolean; rule: ShowIfRule; onChange: (r: ShowIfRule) => void; columns: Col[]; roles: { code: string; name_en: string }[]; self: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const when = rule.when ?? [];
  const setWhen = (w: ShowIfCondition[]) => onChange({ ...rule, when: w.length ? w : undefined });
  const toggle = (k: 'states' | 'roles', v: string) => {
    const cur = rule[k] ?? [];
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    onChange({ ...rule, [k]: next.length ? next : undefined });
  };
  const others = columns.filter((c) => c.code !== self);
  return (
    <div className="space-y-3 text-sm" data-testid="showif-editor">
      <p className="text-mute">{t('showIf.note')}</p>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('showIf.when')}</legend>
        {when.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`showif-cond-${i}`}>
            <select className="input w-auto" aria-label={t('showIf.field')} data-testid={`showif-field-${i}`} value={c.field} onChange={(e) => setWhen(when.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))}>
              {others.map((o) => <option key={o.code} value={o.code}>{(lang === 'ar' && o.label_ar) || o.label_en}</option>)}
            </select>
            <select className="input w-auto" aria-label={t('showIf.op')} data-testid={`showif-op-${i}`} value={c.op} onChange={(e) => {
              const op = e.target.value as ShowIfCondition['op'];
              setWhen(when.map((x, j) => (j === i ? { field: x.field, op, ...(op === 'filled' || op === 'empty' ? {} : { value: op === 'in' ? (Array.isArray(x.value) ? x.value : x.value ? [String(x.value)] : []) : Array.isArray(x.value) ? (x.value[0] ?? '') : (x.value ?? '') }) } : x)));
            }}>
              {SHOW_IF_OPS.map((o) => <option key={o} value={o}>{t(`showIf.op_${o}`)}</option>)}
            </select>
            {c.op !== 'filled' && c.op !== 'empty' && (
              <input className="input w-auto" aria-label={t('showIf.value')} data-testid={`showif-value-${i}`} placeholder={c.op === 'in' ? t('showIf.value_list') : t('showIf.value')}
                value={Array.isArray(c.value) ? c.value.join(', ') : String(c.value ?? '')}
                onChange={(e) => setWhen(when.map((x, j) => (j === i ? { ...x, value: c.op === 'in' ? e.target.value.split(/[,\u060C]/).map((v) => v.trim()).filter(Boolean) : e.target.value } : x)))} />
            )}
            <button type="button" className="btn btn-ghost p-1" aria-label={t('showIf.remove')} data-testid={`showif-remove-${i}`} onClick={() => setWhen(when.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
          </div>
        ))}
        {when.length < 10 && others.length > 0 && (
          <button type="button" className="btn text-xs" data-testid="showif-add" onClick={() => setWhen([...when, { field: others[0]!.code, op: 'filled' }])}><Plus size={12} aria-hidden />{t('showIf.add')}</button>
        )}
      </fieldset>
      {!noStates && (
      <fieldset>
          <legend className="font-semibold">{t('showIf.states')}</legend>
          <div className="flex flex-wrap gap-3">
            {SHOW_IF_STATES.map((s) => (
              <label key={s} className="flex items-center gap-1"><input type="checkbox" data-testid={`showif-state-${s}`} checked={rule.states?.includes(s) ?? false} onChange={() => toggle('states', s)} />{s === 'new' ? t('showIf.state_new') : t(`regState.${s}`)}</label>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="font-semibold">{t('showIf.roles')}</legend>
        <div className="flex flex-wrap gap-3">
          {roles.map((r) => (
            <label key={r.code} className="flex items-center gap-1"><input type="checkbox" data-testid={`showif-role-${r.code}`} checked={rule.roles?.includes(r.code) ?? false} onChange={() => toggle('roles', r.code)} />{r.name_en}</label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
