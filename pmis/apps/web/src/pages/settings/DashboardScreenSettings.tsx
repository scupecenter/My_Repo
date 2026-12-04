import { QueryFallback } from '@/components/States';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { atDefaults, clearDashBrowserKeys, dashBrowserKeys, DASH_SECTION_SEEDS, previewLine, resetSections } from '@/lib/dashScreen';

/**
 * Settings > Screens > Dashboard, top card (DB-P16): where the display options of the dashboard are gathered. It shows what the options do now (a sample line written with
 * the saved format and empty-state wording), lists each option with its state, and resets them: all server options to their defaults (with a reason, If-Match and an audit
 * row like every ui.features save), and separately the dashboard choices kept in this browser. Display only.
 */
export function DashboardScreenSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [rev, setRev] = useState(0);
  const can = canEditDisplayDefaults(me);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dsc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="dsc-loading" />;
  const secs = q.data.sections as unknown as Record<string, unknown>;
  const pv = previewLine(secs, t('dash.na_short'));
  const defaults = atDefaults(secs);
  void rev;
  const mine = dashBrowserKeys().length;
  return (
    <section className="card space-y-3 p-4" data-testid="page-dsc">
      <div><h2 className="font-bold">{t('dsc.title')}</h2><p className="text-sm text-mute">{t('dsc.note')}</p></div>
      <div className="rounded border border-line p-3" data-testid="dsc-preview" aria-label={t('dsc.preview')}>
        <p className="text-xs font-semibold text-mute">{t('dsc.preview')}</p>
        <p className="tnum text-lg" dir="ltr" data-testid="dsc-preview-line"><b data-testid="dsc-preview-count">{pv.count}</b> · <b data-testid="dsc-preview-pct">{pv.pct}</b> · <b data-testid="dsc-preview-na">{pv.na}</b></p>
      </div>
      <ul className="grid gap-1 text-sm sm:grid-cols-2" data-testid="dsc-list">
        {Object.entries(DASH_SECTION_SEEDS).flatMap(([sec, seed]) => Object.keys(seed).map((key) => {
          const cur = ({ ...seed, ...((secs[sec] as Record<string, boolean> | undefined) ?? {}) })[key];
          return (
            <li key={`${sec}.${key}`} className="flex items-center justify-between gap-2" data-testid={`dsc-${sec}-${key}`}>
              <span>{t(`dsc.opt.${sec}.${key}`)}</span>
              <span className={`chip ${cur ? 'border border-accent' : ''}`}>{cur ? t('dsc.on') : t('dsc.off')}</span>
            </li>
          );
        }))}
      </ul>
      {can ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="dsc-reset" disabled={defaults} onClick={() => setOpen(true)}>{t('dsc.reset')}</button>
          {!sure ? (
            <button type="button" className="btn" data-testid="dsc-reset-mine" disabled={mine === 0} onClick={() => setSure(true)}>{t('dsc.reset_mine', { n: mine })}</button>
          ) : (
            <span className="flex items-center gap-2" role="group" aria-label={t('dsc.reset_mine', { n: mine })}>
              <button type="button" className="btn btn-accent" data-testid="dsc-reset-mine-yes" onClick={() => { clearDashBrowserKeys(); setSure(false); setRev((x) => x + 1); toast(t('dsc.mine_done')); }}>{t('dsc.confirm')}</button>
              <button type="button" className="btn" onClick={() => setSure(false)}>{t('common.cancel')}</button>
            </span>
          )}
        </div>
      ) : <p className="text-sm text-mute" data-testid="dsc-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dsc-dialog" title={t('dsc.reset')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...resetSections(secs) } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
