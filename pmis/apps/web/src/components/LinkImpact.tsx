import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLinkImpact } from '@/api/p4c';

/**
 * L-A6: "Impact" of a register record: the records that name it, and the ones that name those (up to three steps), grouped by step, with the site of each,
 * so a change or delay that reaches other sites is visible. Read only; it is loaded when the button is pressed (it walks the links, one read per step).
 */
export function LinkImpact({ registerKey, entityId }: { registerKey: string; entityId: string }) {
  const { t } = useTranslation();
  const [dir, setDir] = useState<'from' | 'to' | null>(null);
  const q = useLinkImpact(registerKey, entityId, dir ?? 'from', dir !== null);
  const d = dir ? q.data : undefined;
  const code = (id: string | null) => (id ? d?.sites.find((s) => s.site_id === id)?.site_code ?? t('impact.other_site') : '—');
  return (
    <section aria-labelledby="rs-impact" data-testid="reg-section-impact" className="space-y-2 text-sm">
      <h3 id="rs-impact" className="font-semibold">{t('impact.title')}</h3>
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="impact-from" aria-pressed={dir === 'from'} onClick={() => setDir('from')}>{t('impact.from')}</button>
        <button type="button" className="btn" data-testid="impact-to" aria-pressed={dir === 'to'} onClick={() => setDir('to')}>{t('impact.to')}</button>
      </div>
      {dir && q.isLoading && <p className="text-mute">{t('common.loading')}</p>}
      {dir && q.isError && <p role="alert" className="text-mute">{t('impact.error')}</p>}
      {d && (
        <div data-testid="impact-result">
          {d.nodes.length === 0 ? <p className="text-mute" data-testid="impact-empty">{t('impact.empty')}</p> : (
            <>
              <p data-testid="impact-summary">
                {t('impact.summary', { count: d.nodes.length, sites: d.sites.filter((s) => s.site_id).length })}{d.truncated ? ` ${t('impact.truncated')}` : ''}
                {d.crosses_site && <span className="chip ms-2 bg-waitBg text-waitInk" data-testid="impact-cross-site">{t('impact.cross_site')}</span>}
              </p>
              {[1, 2, 3].map((n) => {
                const rows = d.nodes.filter((x) => x.depth === n);
                if (rows.length === 0) return null;
                return (
                  <div key={n} data-testid={`impact-step-${n}`}>
                    <div className="text-mute">{t('impact.step', { n })}</div>
                    <ul className="ms-3 space-y-1">
                      {rows.map((r) => (
                        <li key={r.entity_id} className="flex flex-wrap gap-x-3">
                          <Link className="mono underline" to={`/registers/${r.register_key}?record=${r.record_id}`}>{r.title}</Link>
                          <span className="text-mute">{t(`related.register.${r.register_key}`, { defaultValue: r.register_key })}</span>
                          <span className="text-mute">{t(`regState.${r.state}`, { defaultValue: r.state })}</span>
                          <span className={r.site_id && d.site_id && r.site_id !== d.site_id ? 'font-semibold' : 'text-mute'}>{code(r.site_id)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
    </section>
  );
}
