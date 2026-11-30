import { useTranslation } from 'react-i18next';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { applyAppearance, APPEARANCE_DEFAULTS, savedAppearance, type Appearance } from '@/lib/appearance';
import { COUNTDOWN_MAX, setCountdownSeconds, setShowConfirmations } from '@/lib/confirmPrefs';
import { useState } from 'react';
import { CountdownConfirm } from './CountdownConfirm';
import { SettingRow } from './ChangedBadge';
import { Toggle } from './Toggle';
import { useToast } from './Toast';

const LENGTHS = ['0', '3', '5', '8', '10', '15', '30'] as const;

/**
 * Settings > Screens > Interface: the personal confirmation choices of the Settings redesign. "Show confirmations" (default on) hides the success
 * toasts; an error and a lock notice always show. "Countdown on high-risk confirmations" is the seconds OK stays disabled on a high-risk dialog
 * (default 5, 0 = off). Both are appearance dimensions of the profile (migration 1390): saved on the server for the person, across devices; the
 * default shown is the organization default (Settings > Identity) when one is set. An administrator's personal-choice lock is answered with the lock tone.
 * They change no stored project data and touch no security setting. The preview opens a sample high-risk dialog (it does nothing).
 */
export function ConfirmationsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMyProfile();
  const save = useUpdateMyProfile();
  const [demo, setDemo] = useState(false);
  if (!q.data) return <section className="card p-4 text-mute" data-testid="ui-confirmations">{t('common.loading')}</section>;
  const p = q.data;
  const eff = (p.appearance ?? {}) as Appearance;
  const show = (eff.show_confirmations ?? APPEARANCE_DEFAULTS.show_confirmations) !== 'off';
  const secs = eff.confirm_countdown ?? APPEARANCE_DEFAULTS.confirm_countdown;
  const defs = (p.identity?.defaults ?? {}) as Appearance;
  const defShow = (defs.show_confirmations ?? APPEARANCE_DEFAULTS.show_confirmations) !== 'off';
  const defSecs = defs.confirm_countdown ?? APPEARANCE_DEFAULTS.confirm_countdown;
  const choice = p.identity?.allow_user_choice !== false;
  const put = (patch: Pick<Appearance, 'show_confirmations'> | Pick<Appearance, 'confirm_countdown'>) => {
    if (!choice) { toast(t('sui.locked', { name: t('sui.confirm_title') }), 'locked'); return; }
    const own = { ...(p.ui_prefs ?? {}), ...patch } as Appearance;
    save.mutate({ version: p.version, patch: { ui_prefs: own } }, {
      onSuccess: () => {
        applyAppearance({ ...savedAppearance(), ...patch });
        if (patch.show_confirmations) setShowConfirmations(patch.show_confirmations !== 'off');
        if (patch.confirm_countdown) setCountdownSeconds(Number(patch.confirm_countdown));
      },
      onError: () => toast(t('sui.locked', { name: t('sui.confirm_title') }), 'locked'),
    });
  };
  const fmtSecs = (n: string) => (n === '0' ? t('sui.countdown_off') : t('sui.seconds', { count: Number(n) }));
  return (
    <section className="card space-y-2 p-4" data-testid="ui-confirmations">
      <div>
        <h2 className="font-bold">{t('sui.confirm_title')}</h2>
        <p className="text-sm text-mute">{t('sui.confirm_note')}</p>
      </div>
      <SettingRow label={t('sui.show_label')} hint={t('sui.show_hint')} value={show} def={defShow} format={(v) => (v ? t('common.yes') : t('common.no'))} onReset={() => put({ show_confirmations: defShow ? 'on' : 'off' })} testid="ui-confirm-show-row">
        <Toggle checked={show} onChange={(v) => put({ show_confirmations: v ? 'on' : 'off' })} ariaLabel={t('sui.show_label')} lockedReason={choice ? undefined : t('sui.locked_reason')} testid="ui-confirm-show" />
      </SettingRow>
      <SettingRow label={t('sui.countdown_label')} hint={t('sui.countdown_hint')} value={secs} def={defSecs} format={fmtSecs} onReset={() => put({ confirm_countdown: defSecs })} testid="ui-confirm-secs-row">
        <select className="input w-32" aria-label={t('sui.countdown_label')} data-testid="ui-confirm-secs" disabled={!choice} value={secs} onChange={(e) => put({ confirm_countdown: e.target.value as Appearance['confirm_countdown'] })}>
          {[...new Set<string>([...LENGTHS, secs])].filter((n) => Number(n) <= COUNTDOWN_MAX).sort((a, b) => Number(a) - Number(b)).map((n) => <option key={n} value={n}>{fmtSecs(n)}</option>)}
        </select>
      </SettingRow>
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" className="btn" data-testid="ui-confirm-preview" onClick={() => setDemo(true)}>{t('sui.preview_dialog')}</button>
        <button type="button" className="btn" data-testid="ui-confirm-preview-toast" onClick={() => toast(t('sui.n_saved', { count: 3 }))}>{t('sui.preview_toast')}</button>
      </div>
      <CountdownConfirm open={demo} highRisk title={t('sui.preview_title')} confirmLabel={t('sui.preview_action')} onConfirm={() => setDemo(false)} onCancel={() => setDemo(false)} testid="ui-confirm-demo">{t('sui.preview_body')}</CountdownConfirm>
    </section>
  );
}
