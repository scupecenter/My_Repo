import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRegisterLinkHealth } from '@/api/p4c';
import { useRegisterDefs } from '@/api/registers';

/**
 * L3: the link health panel (Settings > Registers > Links, System Admin). One row per declared link with the records that hold a link, the broken ones (the id is no
 * current record of the target) and the ones with no link yet; up to 20 example records of each open in their register in one click. Read only: a record is fixed
 * through its own form, so the fix is versioned and audited like any edit. Shows nothing for a user who may not read it.
 */
export function LinkHealthPanel() {
  const { t, i18n } = useTranslation();
  const q = useRegisterLinkHealth();
  const defs = useRegisterDefs();
  if (q.isLoading || q.isError || !q.data) return null;
  const ar = i18n.language === 'ar';
  const nameOf = (k: string) => { const d = (defs.data ?? []).find((x) => x.register_key === k); return d ? (ar && d.name_ar) || d.name_en : k; };
  return (
    <div className="card space-y-3 p-4" data-testid="link-health-panel">
      <h2 className="font-bold">{t('links.health_title')}</h2>
      <p className="text-sm text-mute">{t('links.health_hint')}</p>
      <ul className="space-y-2 text-sm">
        {q.data.map((l) => {
          const key = `${l.register_key}-${l.field_code}`;
          const bad = l.orphan_rows > 0;
          return (
            <li key={key} className="space-y-1 border-t border-line pt-2" data-testid={`link-health-${key}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{nameOf(l.register_key)}</span><code>{l.field_code}</code><span className="text-mute">→ {nameOf(l.target_register)}</span>
                <span className="chip" title={t('links.health_rows', { with: l.with_value, rows: l.rows })}>{l.with_value}/{l.rows}</span>
                {bad ? <span className="chip bg-lateBg text-lateInk" data-testid={`link-health-orphans-${key}`}>{t('links.health_orphans', { n: l.orphan_rows })}</span>
                  : <span className="chip" data-testid={`link-health-ok-${key}`}>{t('links.health_ok')}</span>}
                {l.empty_rows > 0 && <span className="chip" data-testid={`link-health-empty-${key}`}>{t('links.health_empty', { n: l.empty_rows })}</span>}
              </div>
              {bad && (
                <ul className="flex flex-wrap gap-2">
                  {l.orphans.map((e) => (
                    <li key={e.record_id}><Link className="text-accentText underline" data-testid={`link-health-fix-${e.record_id}`} to={`/registers/${l.register_key}?record=${e.record_id}`}>{t('links.health_fix')} {e.entity_id.slice(0, 8)}</Link></li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
