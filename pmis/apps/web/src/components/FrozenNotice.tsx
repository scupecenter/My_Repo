import { Snowflake } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLoginCfg } from '@/lib/loginCfg';
import { fmtDateTime } from '@/lib/time';
import { Button } from '@/components/ui';

/**
 * The system-frozen screen (migration 0828, items N-107 and N-095): a full-width notice with the maintenance announcement, the until time and a contact link, drawn
 * in the sign-in shell. It is a message and a screen only: nobody is blocked, "Continue to sign in" shows the form. Nothing renders while the admin has not set it.
 */
export function FrozenGate({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const cfg = useLoginCfg();
  const [pass, setPass] = useState(() => sessionStorage.getItem('pmis.frozenSeen') === '1');
  if (!cfg?.frozen || pass) return <>{children}</>;
  const ar = i18n.language === 'ar';
  const ann = cfg.announcement;
  const text = ann ? (ar ? ann.ar || ann.en : ann.en || ann.ar).trim() : '';
  return (
    <section className="auth-enter card space-y-3 p-6 text-center" role="status" data-testid="auth-frozen">
      <Snowflake size={36} className="mx-auto text-accent" aria-hidden />
      <h1 className="text-xl font-bold">{t('auth.frozen_title')}</h1>
      <p className="text-sm" data-testid="auth-frozen-text">{text || t('auth.frozen_default')}</p>
      {cfg.frozen_until && <p className="text-sm text-mute" data-testid="auth-frozen-until">{t('auth.frozen_until', { when: fmtDateTime(cfg.frozen_until, ar ? 'ar' : 'en') })}</p>}
      {cfg.frozen_contact_url && (
        <p><a className="font-semibold text-link hover:underline" data-testid="auth-frozen-contact" href={cfg.frozen_contact_url} target="_blank" rel="noopener noreferrer">{t('auth.frozen_contact')}</a></p>
      )}
      <Button data-testid="auth-frozen-continue" onClick={() => { sessionStorage.setItem('pmis.frozenSeen', '1'); setPass(true); }}>{t('auth.frozen_continue')}</Button>
    </section>
  );
}
