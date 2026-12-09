import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useCompanyRelations } from '@/api/p4c';

/**
 * L8 (0.15.9538): the relations map of a company, drawn from the declared links and the records that name the company (the party of the record,
 * the company's own Companies record, a link to the Companies register). One row per link: source register, link field, target register, how many
 * of the company's records hold a link and how many are broken. Read only; nothing is stored. A broken count opens the link settings.
 */
export function CompanyRelationsMap({ partyId }: { partyId: string }) {
  const { t, i18n } = useTranslation();
  const q = useCompanyRelations(partyId);
  if (q.isLoading) return <p className="text-mute" data-testid="company-relations-loading">{t('common.loading')}</p>;
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  if (q.isError) return <p role="alert" className="text-lateInk" data-testid="company-relations-error">{t('company.relations_failed')}</p>;
  const { nodes, edges } = q.data ?? { nodes: [], edges: [] };
  const name = (key: string) => { const n = nodes.find((x) => x.register_key === key); return n ? ((i18n.language === 'ar' && n.name_ar) || n.name_en) : key; };
  return (
    <section className="card space-y-2 p-4" data-testid="company-relations">
      <h2 className="font-semibold">{t('company.relations_title')}</h2>
      <p className="text-sm text-mute">{t('company.relations_hint')}</p>
      {edges.length === 0 ? <p className="text-sm text-mute" data-testid="company-relations-none">{t('company.relations_none')}</p> : (
        <ul className="space-y-1 text-sm">
          {edges.map((e) => (
            <li key={`${e.from}-${e.field}`} className="flex flex-wrap items-center gap-2" data-testid={`company-relations-edge-${e.from}-${e.field}`}>
              <span className="font-semibold">{name(e.from)}</span>
              <span className="text-mute">→ {e.field} →</span>
              <span className="font-semibold">{name(e.to)}</span>
              <span className="chip" data-testid={`company-relations-rows-${e.from}-${e.field}`}>{t('company.relations_rows', { rows: e.rows, broken: e.broken })}</span>
              {e.broken > 0 && <Link className="chip bg-lateBg text-lateInk underline" to="/settings/registers/columns" data-testid={`company-relations-broken-${e.from}-${e.field}`}>{t('company.relations_open')}</Link>}
            </li>
          ))}
        </ul>
      )}
      {nodes.length > 0 && (
        <p className="text-xs text-mute" data-testid="company-relations-nodes">
          {nodes.map((n) => `${(i18n.language === 'ar' && n.name_ar) || n.name_en} (${n.count})`).join(' · ')}
        </p>
      )}
    </section>
  );
}
