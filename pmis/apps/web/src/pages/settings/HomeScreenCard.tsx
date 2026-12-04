import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { homeChoices, useHomeScreen } from '@/lib/homePref';
import { Combobox } from '@/components/Combobox';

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
      <Combobox testid="ui-home-select" label={t('homeScreen.title')} placeholder={t('homeScreen.default')} emptyText={t('picker.none')} value={choices.some((c) => c.to === to) ? (to as string) : ''}
          options={[{ id: '', label: t('homeScreen.default') }, ...choices.map((c) => ({ id: c.to, label: `${t(c.key === 'sites' ? 'nav.sites_all' : `nav.${c.key}`)}` }))]} onChange={(id) => setTo(id === '' ? null : id)} />
    </section>
  );
}
