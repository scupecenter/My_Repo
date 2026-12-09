import { Star } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetUiProfileDefault, useUiProfileDefault, useUiProfileOps, useUiProfiles, type UiProfile, type UiProfileDefaultValues } from '@/api/uiProfiles';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { applyProfile, captureProfile, clearOwnChoices, differsFrom, PROFILE_KEYS, type ProfileValues } from '@/lib/uiProfile';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const reload = () => window.setTimeout(() => window.location.reload(), 150);

/**
 * Settings > Screens > Interface > "My UI profiles" (migration 0881): save the display choices of this browser under a name, make one the favourite (it is applied after sign-in),
 * switch to another, rename it, replace its choices with the current ones, or delete it (hidden, never removed). Everything here is the person's own.
 */
export function UiProfilesCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useUiProfiles();
  const ops = useUiProfileOps();
  const [name, setName] = useState('');
  const [fav, setFav] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<UiProfile | null>(null);
  const [newName, setNewName] = useState('');
  if (q.isError) return null;
  const items = q.data?.items ?? [];
  const run = (p: Promise<unknown>, done: string) => p.then(() => { setErr(null); toast(t(done)); }, (e: unknown) => setErr(errText(e, t)));
  const save = () => {
    const n = name.trim();
    if (!n) { setErr(t('uiprof.name_required')); return; }
    void run(ops.save.mutateAsync({ name: n, values: captureProfile() as never, favourite: fav }).then(() => { setName(''); setFav(false); }), 'uiprof.saved');
  };
  const apply = (p: UiProfile) => { if (applyProfile(p.values as ProfileValues)) { toast(t('uiprof.applied', { name: p.name })); reload(); } else toast(t('uiprof.same')); };
  return (
    <section className="card space-y-3 p-4" data-testid="ui-profiles">
      <div>
        <h2 className="text-base font-semibold">{t('uiprof.title')}</h2>
        <p className="text-xs text-mute">{t('uiprof.note')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <label className="block text-sm font-semibold" htmlFor="uiprof-name">{t('uiprof.name')}</label>
          <input id="uiprof-name" className="input mt-1 w-full" maxLength={60} data-testid="uiprof-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" data-testid="uiprof-fav" checked={fav} onChange={(e) => setFav(e.target.checked)} />{t('uiprof.make_favourite')}</label>
        <Tip text={t('uiprof.save_tip')}><button className="btn btn-accent" data-testid="uiprof-save" disabled={ops.save.isPending} aria-label={t('uiprof.save')} onClick={save}>{t('uiprof.save')}</button></Tip>
      </div>
      {err && <p className="text-sm text-danger" role="alert" data-testid="uiprof-error">{err}</p>}
      {items.length === 0
        ? <p className="text-sm text-mute" data-testid="uiprof-empty">{t('uiprof.empty')}</p>
        : (
          <ul className="divide-y divide-line" data-testid="uiprof-list">
            {items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2" data-testid={`uiprof-${p.name}`}>
                <span className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
                  {p.favourite && <Star size={14} aria-label={t('uiprof.favourite')} className="text-warnText" />}
                  <span className="truncate">{p.name}</span>
                  <span className="text-xs font-normal text-mute">{t('uiprof.differs', { count: differsFrom(p.values as ProfileValues) })}</span>
                </span>
                <Tip text={t('uiprof.apply_tip')}><button className="btn" data-testid={`uiprof-apply-${p.name}`} aria-label={`${t('uiprof.apply')}: ${p.name}`} onClick={() => apply(p)}>{t('uiprof.apply')}</button></Tip>
                <Tip text={t(p.favourite ? 'uiprof.unfavourite_tip' : 'uiprof.favourite_tip')}>
                  <button className="btn" data-testid={`uiprof-favourite-${p.name}`} aria-pressed={p.favourite} aria-label={`${t(p.favourite ? 'uiprof.unfavourite' : 'uiprof.set_favourite')}: ${p.name}`}
                    onClick={() => void run(ops.update.mutateAsync({ id: p.id, patch: { favourite: !p.favourite } }), 'uiprof.saved')}>{t(p.favourite ? 'uiprof.unfavourite' : 'uiprof.set_favourite')}</button>
                </Tip>
                <Tip text={t('uiprof.replace_tip')}><button className="btn" data-testid={`uiprof-replace-${p.name}`} aria-label={`${t('uiprof.replace')}: ${p.name}`}
                  onClick={() => void run(ops.update.mutateAsync({ id: p.id, patch: { values: captureProfile() as never } }), 'uiprof.saved')}>{t('uiprof.replace')}</button></Tip>
                <button className="btn" data-testid={`uiprof-rename-${p.name}`} aria-label={`${t('uiprof.rename')}: ${p.name}`} onClick={() => { setRenaming(p); setNewName(p.name); }}>{t('uiprof.rename')}</button>
                <button className="btn" data-testid={`uiprof-delete-${p.name}`} aria-label={`${t('uiprof.delete')}: ${p.name}`} onClick={() => void run(ops.archive.mutateAsync(p.id), 'uiprof.deleted')}>{t('uiprof.delete')}</button>
              </li>
            ))}
          </ul>
        )}
      <div>
        <button className="btn" data-testid="uiprof-reset" onClick={() => { clearOwnChoices(); toast(t('uiprof.reset_done')); reload(); }}>{t('uiprof.reset')}</button>
        <p className="mt-1 text-xs text-mute">{t('uiprof.reset_note')}</p>
      </div>
      {renaming && (
        <FormDialog open onClose={() => setRenaming(null)} testid="uiprof-rename-dialog" title={t('uiprof.rename')} busy={ops.update.isPending} error={ops.update.isError ? errText(ops.update.error, t) : null} withReason={false}
          onSubmit={() => ops.update.mutate({ id: renaming.id, patch: { name: newName.trim() } }, { onSuccess: () => { setRenaming(null); toast(t('uiprof.saved')); } })}>
          <input className="input w-full" maxLength={60} aria-label={t('uiprof.name')} data-testid="uiprof-rename-input" value={newName} onChange={(e) => setNewName(e.target.value)} />
        </FormDialog>
      )}
    </section>
  );
}

const DEFAULT_BOOLS = ['celebrate', 'swipe', 'nav_icons', 'nav_auto'] as const;
const sel = (v: unknown): string => (v === true ? 'on' : v === false ? 'off' : v === undefined ? 'none' : String(v));

/**
 * Settings > Screens > Interface > "Default profile for everyone" (migration 0881, setting ui.profile_default). A System Admin sets what the choices are for a device that has not
 * set them yet. A person's own choice and favourite profile win. The six comfort switches have their own default above. Saved with a reason and a step-up (audited).
 */
export function UiProfileDefaultCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useUiProfileDefault(), set = useSetUiProfileDefault();
  const [draft, setDraft] = useState<UiProfileDefaultValues | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const cur = q.data.values as UiProfileDefaultValues;
  const v = draft ?? cur;
  const dirty = JSON.stringify(Object.entries(v).sort()) !== JSON.stringify(Object.entries(cur).sort());
  const ro = !q.data.can_edit;
  const change = (k: string, val: string) => { const n: Record<string, unknown> = { ...v }; if (val === 'none') delete n[k]; else if (k === 'motion' || k === 'site_layout') n[k] = val; else n[k] = val === 'on'; setDraft(n as UiProfileDefaultValues); };
  const row = (k: string, opts: [string, string][]) => (
    <div key={k} className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor={`uiprof-def-${k}`} className="min-w-48 flex-1 font-semibold">{t(`uiprof.def_${k}`)}</label>
      <select id={`uiprof-def-${k}`} className="input" data-testid={`uiprof-def-${k}`} disabled={ro} value={sel((v as Record<string, unknown>)[k])} onChange={(e) => change(k, e.target.value)}>
        <option value="none">{t('uiprof.def_none')}</option>
        {opts.map(([val, label]) => <option key={val} value={val}>{t(label)}</option>)}
      </select>
    </div>
  );
  const onOff: [string, string][] = [['on', 'ui.extra_on'], ['off', 'ui.extra_off']];
  const save = (reason: string, done?: () => void) => set.mutate({ version: q.data.version, values: v, reason }, { onSuccess: () => { setDraft(null); done?.(); } });
  return (
    <section className="card space-y-3 p-4" data-testid="ui-profile-default">
      <div>
        <h2 className="text-base font-semibold">{t('uiprof.def_title')}</h2>
        <p className="text-xs text-mute">{t('uiprof.def_note')}</p>
      </div>
      {DEFAULT_BOOLS.map((k) => row(k, onOff))}
      {row('motion', [['auto', 'uiprof.motion_auto'], ['reduced', 'uiprof.motion_reduced']])}
      {row('site_layout', [['list', 'uiprof.layout_list'], ['row', 'uiprof.layout_row'], ['timeline', 'uiprof.layout_timeline']])}
      {ro
        ? <p className="text-xs text-mute" data-testid="uiprof-def-readonly">{t('uiprof.def_readonly')}</p>
        : <Tip text={t('uiprof.def_save_tip')}><button className="btn btn-accent" data-testid="uiprof-def-save" disabled={!dirty} aria-label={t('common.save')} onClick={() => setOpen(true)}>{t('common.save')}</button></Tip>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('uiprof.def_title')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data.version, values: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="uiprof-def-dialog" title={t('uiprof.def_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason, () => { toast(t('settings.audited')); setOpen(false); })}>
          <p className="text-sm text-mute" data-testid="uiprof-def-confirm">{t('uiprof.def_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
export { PROFILE_KEYS };
