import { useTranslation } from 'react-i18next';
import { useRoles } from '@/api/admin';
import { useSavedViews } from '@/api/views';
import type { RoleView } from '@/lib/roleViews';

export const ROLE_VIEW_SCREENS = ['my-work', 'approvals', 'site-tasks', 'tasks-board', 'audit-log', 'field-changes', 'system-log'] as const;

function ViewSelect({ screen, value, onChange, disabled, testid }: { screen: string; value: string; onChange: (v: string) => void; disabled: boolean; testid: string }) {
  const { t } = useTranslation();
  const q = useSavedViews(screen);
  const items = q.data?.items ?? [];
  return (
    <select className="input py-1" aria-label={t('roleviews.view')} data-testid={testid} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">–</option>
      {value && !items.some((v) => v.id === value) && <option value={value}>{t('roleviews.hidden_view')}</option>}
      {items.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
    </select>
  );
}

/** V-6: one row per role and screen. The first matching row wins for a person; the person opens it only when the view is one they can already see. */
export function RoleViewsEditor({ items, onChange, disabled }: { items: RoleView[]; onChange: (next: RoleView[]) => void; disabled: boolean }) {
  const { t } = useTranslation();
  const roles = useRoles().data ?? [];
  const put = (i: number, patch: Partial<RoleView>) => onChange(items.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <div className="space-y-2" data-testid="ui-roleviews-list">
      {items.map((e, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`ui-roleviews-row-${i}`}>
          <select className="input py-1" aria-label={t('roleviews.role')} data-testid={`ui-roleviews-role-${i}`} disabled={disabled} value={e.role_id} onChange={(ev) => put(i, { role_id: ev.target.value })}>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name_en}</option>)}
          </select>
          <select className="input py-1" aria-label={t('roleviews.screen')} data-testid={`ui-roleviews-screen-${i}`} disabled={disabled} value={e.screen_key} onChange={(ev) => put(i, { screen_key: ev.target.value, view_id: '' })}>
            {ROLE_VIEW_SCREENS.map((s) => <option key={s} value={s}>{t(`roleviews.screen_${s}`)}</option>)}
          </select>
          <ViewSelect screen={e.screen_key} value={e.view_id} disabled={disabled} testid={`ui-roleviews-view-${i}`} onChange={(v) => put(i, { view_id: v })} />
          <button type="button" className="btn" disabled={disabled} aria-label={t('roleviews.remove')} title={t('roleviews.remove')} data-testid={`ui-roleviews-remove-${i}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="btn" disabled={disabled || !roles.length || items.length >= 100} data-testid="ui-roleviews-add"
        onClick={() => onChange([...items, { role_id: roles[0]!.id, screen_key: 'my-work', view_id: '' }])}>{t('roleviews.add')}</button>
    </div>
  );
}
