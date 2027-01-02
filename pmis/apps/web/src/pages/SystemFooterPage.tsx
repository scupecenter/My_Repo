import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { Link, useParams } from 'react-router-dom';
import { useSystemFooterPublic } from '@/api/clientSetup';
import { AuthToolbar } from '@/components/AuthShell';
import { SystemFooter } from '@/components/SystemFooter';
import { defaultSystemFooter, footerKeyFromRoute, safeFooterUrl, systemFooterNotice } from '@/lib/systemFooter';

/** One built-in footer page (12230): Terms, Privacy, Security, Support, Documentation, Status,
 * Cookie preferences, or Do not share my personal information. Admin text replaces the standard
 * bilingual default for that page; the identifier is read from its one code source and the year is derived. */
export function SystemFooterPage() {
  const { key: routeKey } = useParams();
  const { t, i18n } = useTranslation();
  const q = useSystemFooterPublic();
  const data = q.data ?? defaultSystemFooter();
  const isVersion = routeKey === 'version';
  const key = isVersion ? null : footerKeyFromRoute(routeKey);
  const health = useQuery({ queryKey: ['system-footer-health'], queryFn: () => api.get<{ status: string }>('/health'), enabled: key === 'status', staleTime: 30_000, retry: 1 });
  const healthState = health.isLoading ? 'checking' : health.isError ? 'unavailable' : ['ok', 'degraded', 'down'].includes(health.data?.status ?? '') ? health.data!.status : 'unavailable';
  const ar = i18n.language === 'ar';
  const link = key ? data.links[key] : undefined;
  const unavailable = !isVersion && (!key || (q.data !== undefined && !link));
  const title = isVersion ? t('systemFooter.links.version') : key ? ((ar ? link?.title_ar || link?.title_en : link?.title_en || link?.title_ar)?.trim() || t(`systemFooter.links.${key}`)) : t('systemFooter.unavailable_title');
  const body = isVersion ? t('systemFooter.pages.version', { version: data.system_version || '—' }) : key ? ((ar ? link?.body_ar || link?.body_en : link?.body_en || link?.body_ar)?.trim() || t(`systemFooter.pages.${key}`)) : '';
  const entity = (ar ? data.responsible_entity_ar || data.responsible_entity_en : data.responsible_entity_en || data.responsible_entity_ar).trim();
  const jurisdiction = (ar ? data.jurisdiction_ar || data.jurisdiction_en : data.jurisdiction_en || data.jurisdiction_ar).trim();
  const contactUrl = safeFooterUrl(data.contact_url);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-6 p-4 sm:p-8" data-testid="system-footer-page" data-key={isVersion ? 'version' : key ?? 'unknown'}>
      <div className="flex items-center justify-between gap-3">
        <Link className="font-bold text-link hover:underline" to="/login">{systemFooterNotice()}</Link>
        <AuthToolbar />
      </div>
      <article className="card space-y-4 p-5 sm:p-8">
        <h1 className="text-2xl font-bold">{title}</h1>
        {unavailable ? <p className="text-mute" data-testid="system-footer-unavailable">{t('systemFooter.unavailable')}</p> : (
          <>
            <p className="text-sm text-mute" data-testid="system-footer-effective">
              {data.effective_date ? t('systemFooter.effective', { date: data.effective_date }) : t('systemFooter.effective_default')}
              {data.system_version ? ` · ${t('systemFooter.version', { version: data.system_version })}` : ''}
            </p>
            {key === 'status' && <p className="font-semibold" data-testid="system-footer-live-status">{t('systemFooter.status_live')}: {t(`systemFooter.status_${healthState}`)}</p>}
            {body.split(/\n{2,}/).map((para, i) => <p key={i} className="whitespace-pre-line leading-7">{para}</p>)}
            {key === 'documentation' && <p><Link className="font-semibold text-link hover:underline" data-testid="system-footer-guide" to="/guide">{t('systemFooter.guide_open')}</Link></p>}
            {(entity || jurisdiction || data.contact_email || contactUrl) && (
              <section className="space-y-1 border-t border-line pt-4 text-sm" data-testid="system-footer-responsible">
                <h2 className="font-bold">{t('systemFooter.responsible')}</h2>
                {entity && <p>{entity}</p>}
                {jurisdiction && <p>{t('systemFooter.jurisdiction', { value: jurisdiction })}</p>}
                {data.contact_email && <p><a className="text-link hover:underline" href={`mailto:${data.contact_email}`}>{data.contact_email}</a></p>}
                {contactUrl && <p><a className="text-link hover:underline" href={contactUrl} target="_blank" rel="noopener noreferrer">{contactUrl}</a></p>}
              </section>
            )}
          </>
        )}
      </article>
      <SystemFooter surface="login" />
    </main>
  );
}
