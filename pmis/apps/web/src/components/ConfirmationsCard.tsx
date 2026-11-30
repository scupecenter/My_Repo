import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COUNTDOWN_DEFAULT, COUNTDOWN_MAX, countdownSeconds, setCountdownSeconds, setShowConfirmations, showConfirmations } from '@/lib/confirmPrefs';
import { CountdownConfirm } from './CountdownConfirm';
import { SettingRow } from './ChangedBadge';
import { Toggle } from './Toggle';
import { useToast } from './Toast';

const LENGTHS = [0, 3, 5, 8, 10, 15, 30] as const;

/**
 * Settings > Screens > Interface: the personal confirmation choices of the Settings redesign. "Show confirmations" (default on) hides the success
 * toasts; an error and a lock notice always show. "Countdown on high-risk confirmations" is the seconds OK stays disabled on a high-risk dialog
 * (default 5, 0 = off). Both are saved in this browser at once, like Motion; they change no stored data and touch no security setting.
 * The preview opens a sample high-risk dialog (it does nothing).
 */
export function ConfirmationsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const [show, setShow] = useState(showConfirmations);
  const [secs, setSecs] = useState(countdownSeconds);
  const [demo, setDemo] = useState(false);
  const changeShow = (v: boolean) => { setShowConfirmations(v); setShow(v); };
  const changeSecs = (n: number) => { setCountdownSeconds(n); setSecs(n); };
  const fmtSecs = (n: number) => (n === 0 ? t('sui.countdown_off') : t('sui.seconds', { count: n }));
  return (
    <section className="card space-y-2 p-4" data-testid="ui-confirmations">
      <div>
        <h2 className="font-bold">{t('sui.confirm_title')}</h2>
        <p className="text-sm text-mute">{t('sui.confirm_note')}</p>
      </div>
      <SettingRow label={t('sui.show_label')} hint={t('sui.show_hint')} value={show} def format={(v) => (v ? t('common.yes') : t('common.no'))} onReset={() => changeShow(true)} testid="ui-confirm-show-row">
        <Toggle checked={show} onChange={changeShow} ariaLabel={t('sui.show_label')} testid="ui-confirm-show" />
      </SettingRow>
      <SettingRow label={t('sui.countdown_label')} hint={t('sui.countdown_hint')} value={secs} def={COUNTDOWN_DEFAULT} format={fmtSecs} onReset={() => changeSecs(COUNTDOWN_DEFAULT)} testid="ui-confirm-secs-row">
        <select className="input w-32" aria-label={t('sui.countdown_label')} data-testid="ui-confirm-secs" value={secs} onChange={(e) => changeSecs(Number(e.target.value))}>
          {[...new Set<number>([...LENGTHS, secs])].filter((n) => n <= COUNTDOWN_MAX).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{fmtSecs(n)}</option>)}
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
