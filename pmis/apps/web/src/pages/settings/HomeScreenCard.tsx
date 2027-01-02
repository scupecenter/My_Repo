import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useMyProfile } from '@/api/profile';
import { homeChoices, useHomeScreen } from '@/lib/homePref';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Screens > Interface, personal card (N-082; deep review item 20, migration 4071): the page opened after sign-in. Whoever opens the
 * page chooses for themselves; no admin right, reason or audit row of its own (the choice saves through the audited own-profile door, like every
 * appearance dimension). The organization default comes from Settings > Identity; while the personal appearance choice is locked, the card shows
 * the effective screen read-only. The note says where the default comes from.
 */
export function HomeScreenCard() {
  const { t } = useTranslation();
  const me = useMe(true).data;
  const profile = useMyProfile().data;
  const [to, setTo] = useHomeScreen();
  const choices = homeChoices(me?.effective.nav);
  const choice = profile?.identity.allow_user_choice ?? true;
  return (
    <section className="card space-y-2 p-4" data-testid="ui-home-screen">
      <div>
        <h2 className="font-bold">{t('homeScreen.title')}</h2>
        <p className="text-sm text-mute">{t('homeScreen.note')}</p>
      </div>
      <Select className="input w-72" data-testid="ui-home-select" aria-label={t('homeScreen.title')} value={choices.some((c) => c.to === to) ? (to as string) : ''} onChange={(e) => setTo(e.target.value === '' ? null : e.target.value)}>
      <select className="input w-72" data-testid="ui-home-select" aria-label={t('homeScreen.title')} disabled={!choice} value={choices.some((c) => c.to === to) ? (to as string) : ''} onChange={(e) => setTo(e.target.value === '' ? null : e.target.value)}>
        <option value="">{t('homeScreen.default')}</option>
        {choices.map((c) => <option key={c.key} value={c.to}>{t(c.key === 'sites' ? 'nav.sites_all' : `nav.${c.key}`)}</option>)}
      </Select>
      </select>
      {!choice && <p className="text-xs text-mute" data-testid="ui-home-locked">{t('homeScreen.locked')}</p>}
    </section>
  );
}
