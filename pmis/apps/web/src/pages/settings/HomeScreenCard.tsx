import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { homeChoices, useHomeScreen } from '@/lib/homePref';
import { ChooserSelect } from '@/components/ui';

/** Settings > Screens > Interface, personal card (N-082): the page opened after sign-in. Whoever opens the page chooses for themselves; no admin right, reason or audit row. */
export function HomeScreenCard() {
  const { t } = useTranslation();
  const me = useMe(true).data;
  const [to, setTo] = useHomeScreen();
  const choices = homeChoices(me?.effective.nav);
  return (
    <section className="card space-y-2 p-4" data-testid="ui-home-screen">
      <div>
        <h2 className="font-bold">{t('homeScreen.title')}</h2>
        <p className="text-sm text-mute">{t('homeScreen.note')}</p>
      </div>
      <ChooserSelect testid="ui-home-select" label={t('homeScreen.title')} value={choices.some((c) => c.to === to) ? (to as string) : ''} onChange={(v) => setTo(v === '' ? null : v)} placeholder={t('homeScreen.default')} noneLabel={t('homeScreen.default')} width="w-72"
        options={choices.map((c) => ({ id: c.to as string, label: t(c.key === 'sites' ? 'nav.sites_all' : `nav.${c.key}`) }))} />
    </section>
  );
}
