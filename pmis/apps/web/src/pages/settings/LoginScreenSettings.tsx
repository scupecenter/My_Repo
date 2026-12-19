import { SwitchRow } from '@/components/SwitchRow';
import { ImagePlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { usePutLoginBackground, useSetLoginBackgroundEnabled } from '@/api/settings';
import type { LoginPage, LoginPagePublic } from '@/api/types';
import { AuthShell } from '@/components/AuthShell';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { LoginCfgOverride, LoginPreviewFlag, OVERLAY_COLORS } from '@/lib/loginCfg';
import i18n from '@/i18n';
import { PlainInput } from '@/components/fieldTypeLibrary';

/** The screen fields of the sign-in page (migration 0828): layout, info panel, background images, overlay and the system-frozen notice. Render only. */
export type ScreenDraft = Pick<LoginPage, 'layout' | 'panel_side' | 'panel_title_en' | 'panel_title_ar' | 'panel_text_en' | 'panel_text_ar' | 'panel_bullets_en' | 'panel_bullets_ar' | 'bg_mode' | 'bg_transition' | 'bg_interval_s' | 'overlay_color' | 'overlay_opacity' | 'frozen' | 'frozen_until' | 'frozen_contact_url'>;

export const SCREEN_DEFAULTS: ScreenDraft = {
  layout: 'split', panel_side: 'start', panel_title_en: '', panel_title_ar: '', panel_text_en: '', panel_text_ar: '', panel_bullets_en: [], panel_bullets_ar: [],
  bg_mode: 'graphic', bg_transition: 'fade', bg_interval_s: 8, overlay_color: 'default', overlay_opacity: 40, frozen: false, frozen_until: null, frozen_contact_url: '',
};
export const screenOf = (c: LoginPage): ScreenDraft => ({
  layout: c.layout, panel_side: c.panel_side, panel_title_en: c.panel_title_en, panel_title_ar: c.panel_title_ar, panel_text_en: c.panel_text_en, panel_text_ar: c.panel_text_ar,
  panel_bullets_en: [...c.panel_bullets_en], panel_bullets_ar: [...c.panel_bullets_ar], bg_mode: c.bg_mode, bg_transition: c.bg_transition, bg_interval_s: c.bg_interval_s,
  overlay_color: c.overlay_color, overlay_opacity: c.overlay_opacity, frozen: c.frozen, frozen_until: c.frozen_until, frozen_contact_url: c.frozen_contact_url,
});
/** The values that are sent: trimmed, empty bullets dropped. */
export const cleanScreen = (d: ScreenDraft): ScreenDraft => ({
  ...d, panel_title_en: d.panel_title_en.trim(), panel_title_ar: d.panel_title_ar.trim(), panel_text_en: d.panel_text_en.trim(), panel_text_ar: d.panel_text_ar.trim(),
  panel_bullets_en: d.panel_bullets_en.map((b) => b.trim()).filter(Boolean), panel_bullets_ar: d.panel_bullets_ar.map((b) => b.trim()).filter(Boolean), frozen_contact_url: d.frozen_contact_url.trim(),
});
export const screenValid = (d: ScreenDraft) => d.bg_interval_s >= 3 && d.bg_interval_s <= 60 && d.overlay_opacity >= 0 && d.overlay_opacity <= 80
  && (d.frozen_contact_url.trim() === '' || /^(https?:\/\/|mailto:)/i.test(d.frozen_contact_url.trim()));

const COLORS = ['default', 'teal', 'blue', 'violet', 'green', 'orange', 'red', 'amber'] as const;
const toLocal = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : '');

/** Settings > Screens > Login page: layout, info panel, background images, overlay and the frozen notice (items N-104 to N-107). */
export function LoginScreenFields({ v, patch, ro, cur }: { v: ScreenDraft; patch: (p: Partial<ScreenDraft>) => void; ro: boolean; cur: LoginPage }) {
  const { t } = useTranslation();
  const bullets = (k: 'panel_bullets_en' | 'panel_bullets_ar') => (
    <div className="space-y-1">
      {v[k].map((b, i) => (
        <PlainInput key={i} type="text" code={`lp-${k}-${i}`} disabled={ro} value={b}
          onChange={(nv) => patch({ [k]: v[k].map((x, j) => (j === i ? nv : x)) })}
          extra={{ className: 'input w-full', dir: k === 'panel_bullets_ar' ? 'rtl' : 'ltr', maxLength: 100, testid: `lp-${k}-${i}`, 'aria-label': t(`loginPage.${k}`, { n: i + 1 }) }} />))}
      {v[k].length < 4 && <button type="button" className="btn" data-testid={`lp-${k}-add`} disabled={ro} onClick={() => patch({ [k]: [...v[k], ''] })}>{t('loginPage.bullet_add')}</button>}
    </div>);
  return (
    <>
      <fieldset className="space-y-2" data-testid="lp-layout">
        <legend className="mb-1 text-sm font-semibold">{t('loginPage.layout')}</legend>
        <p className="text-xs text-mute">{t('loginPage.layout_note')}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('loginPage.layout')}>
          {(['split', 'single'] as const).map((l) => (
            <label key={l} className={`chip cursor-pointer border ${v.layout === l ? 'border-accent bg-accentSoft text-accentText' : 'border-line bg-card text-mute'}`} data-testid={`lp-layout-${l}`}>
              <PlainInput type="radio" code="field" value={(v.layout === l) ? 'true' : ''} onChange={() => patch({ layout: l })} disabled={ro} extra={{ name: "lp-layout", className: "sr-only" }} />{t(`loginPage.layout_${l}`)}
            </label>))}
          {v.layout === 'split' && (['start', 'end'] as const).map((s) => (
            <label key={s} className={`chip cursor-pointer border ${v.panel_side === s ? 'border-accent bg-accentSoft text-accentText' : 'border-line bg-card text-mute'}`} data-testid={`lp-side-${s}`}>
              <PlainInput type="radio" code="field" value={(v.panel_side === s) ? 'true' : ''} onChange={() => patch({ panel_side: s })} disabled={ro} extra={{ name: "lp-side", className: "sr-only" }} />{t(`loginPage.side_${s}`)}
            </label>))}
        </div>
      </fieldset>

      {v.layout === 'split' && (
        <fieldset className="space-y-2" data-testid="lp-panel">
          <legend className="mb-1 text-sm font-semibold">{t('loginPage.panel')}</legend>
          <p className="text-xs text-mute">{t('loginPage.panel_note')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="block text-sm font-semibold" htmlFor="lp-ptitle-en">{t('loginPage.panel_title_en')}</label><PlainInput type="text" code="lp-panel-title-en" value={v.panel_title_en} onChange={(nv) => patch({ panel_title_en: nv })} disabled={ro} extra={{ id: "lp-ptitle-en", dir: "ltr", maxLength: 80, className: "input mt-1 w-full", testid: "lp-panel-title-en" }} /></div>
            <div><label className="block text-sm font-semibold" htmlFor="lp-ptitle-ar">{t('loginPage.panel_title_ar')}</label><PlainInput type="text" code="lp-panel-title-ar" value={v.panel_title_ar} onChange={(nv) => patch({ panel_title_ar: nv })} disabled={ro} extra={{ id: "lp-ptitle-ar", dir: "rtl", maxLength: 80, className: "input mt-1 w-full", testid: "lp-panel-title-ar" }} /></div>
            <div><label className="block text-sm font-semibold" htmlFor="lp-ptext-en">{t('loginPage.panel_text_en')}</label><PlainInput type="longtext" code="lp-panel-text-en" value={v.panel_text_en} onChange={(nv) => patch({ panel_text_en: nv })} disabled={ro} extra={{ id: "lp-ptext-en", dir: "ltr", rows: 2, maxLength: 400, className: "input mt-1 w-full", testid: "lp-panel-text-en" }} /></div>
            <div><label className="block text-sm font-semibold" htmlFor="lp-ptext-ar">{t('loginPage.panel_text_ar')}</label><PlainInput type="longtext" code="lp-panel-text-ar" value={v.panel_text_ar} onChange={(nv) => patch({ panel_text_ar: nv })} disabled={ro} extra={{ id: "lp-ptext-ar", dir: "rtl", rows: 2, maxLength: 400, className: "input mt-1 w-full", testid: "lp-panel-text-ar" }} /></div>
            <div><p className="text-sm font-semibold">{t('loginPage.bullets_en')}</p>{bullets('panel_bullets_en')}</div>
            <div><p className="text-sm font-semibold">{t('loginPage.bullets_ar')}</p>{bullets('panel_bullets_ar')}</div>
          </div>
        </fieldset>
      )}

      <fieldset className="space-y-2" data-testid="lp-bg">
        <legend className="mb-1 text-sm font-semibold">{t('loginPage.bg')}</legend>
        <p className="text-xs text-mute">{t('loginPage.bg_note')}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('loginPage.bg')}>
          {(['graphic', 'images'] as const).map((m) => (
            <label key={m} className={`chip cursor-pointer border ${v.bg_mode === m ? 'border-accent bg-accentSoft text-accentText' : 'border-line bg-card text-mute'}`} data-testid={`lp-bgmode-${m}`}>
              <PlainInput type="radio" code="field" value={(v.bg_mode === m) ? 'true' : ''} onChange={() => patch({ bg_mode: m })} disabled={ro} extra={{ name: "lp-bgmode", className: "sr-only" }} />{t(`loginPage.bgmode_${m}`)}
            </label>))}
        </div>
        {v.bg_mode === 'images' && (
          <>
            <BackgroundSlots cur={cur} ro={ro} />
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-semibold">{t('loginPage.bg_transition')}
                <select className="input mt-1 w-full" data-testid="lp-bg-transition" disabled={ro} value={v.bg_transition} onChange={(e) => patch({ bg_transition: e.target.value as ScreenDraft['bg_transition'] })}>
                  {(['fade', 'slide', 'zoom'] as const).map((x) => <option key={x} value={x}>{t(`loginPage.transition_${x}`)}</option>)}
                </select></label>
              <label className="block text-sm font-semibold">{t('loginPage.bg_interval')}
                <PlainInput type="number" code="lp-bg-interval" value={String((v.bg_interval_s) ?? '')} onChange={(nv) => patch({ bg_interval_s: Number(nv) })} disabled={ro} extra={{ min: 3, max: 60, className: "input mt-1 w-full", testid: "lp-bg-interval" }} /></label>
              <label className="block text-sm font-semibold">{t('loginPage.overlay_opacity')}
                <PlainInput type="number" code="lp-overlay-opacity" value={String((v.overlay_opacity) ?? '')} onChange={(nv) => patch({ overlay_opacity: Number(nv) })} disabled={ro} extra={{ min: 0, max: 80, className: "input mt-1 w-full", testid: "lp-overlay-opacity" }} /></label>
            </div>
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t('loginPage.overlay_color')}>
              <span className="text-sm font-semibold">{t('loginPage.overlay_color')}</span>
              {COLORS.map((c) => (
                <label key={c} className={`chip cursor-pointer gap-1 border ${v.overlay_color === c ? 'border-accent bg-accentSoft text-accentText' : 'border-line bg-card text-mute'}`} data-testid={`lp-overlay-${c}`}>
                  <PlainInput type="radio" code="field" value={(v.overlay_color === c) ? 'true' : ''} onChange={() => patch({ overlay_color: c })} disabled={ro} extra={{ name: "lp-overlay", className: "sr-only" }} />
                  <span className="inline-block h-3 w-3 rounded-full border border-line" style={{ background: OVERLAY_COLORS[c] }} aria-hidden />{t(`loginPage.color_${c}`)}
                </label>))}
            </div>
            <p className="text-xs text-mute">{t('loginPage.bg_motion')}</p>
          </>
        )}
      </fieldset>

      <fieldset className="space-y-2" data-testid="lp-frozen">
        <legend className="mb-1 text-sm font-semibold">{t('loginPage.frozen')}</legend>
        <p className="text-xs text-mute">{t('loginPage.frozen_note')}</p>
        <SwitchRow label={t('loginPage.frozen_on')} checked={v.frozen} disabled={ro} testid="lp-frozen-on" onChange={(on) => patch({ frozen: on })} />
        <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="lp-frozen-on" value={(v.frozen) ? 'true' : ''} onChange={(nv) => patch({ frozen: (nv === 'true') })} disabled={ro} extra={{ testid: "lp-frozen-on" }} />{t('loginPage.frozen_on')}</label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">{t('loginPage.frozen_until')}
            <PlainInput type="datetime-local" code="lp-frozen-until" disabled={ro} value={toLocal(v.frozen_until)} onChange={(nv) => patch({ frozen_until: nv ? new Date(nv).toISOString() : null })} extra={{ className: 'input mt-1 w-full', testid: 'lp-frozen-until' }} /></label>
          <label className="block text-sm font-semibold">{t('loginPage.frozen_contact')}
            <PlainInput type="text" code="lp-frozen-contact" value={v.frozen_contact_url} onChange={(nv) => patch({ frozen_contact_url: nv })} disabled={ro} extra={{ dir: "ltr", maxLength: 300, className: "input mt-1 w-full", testid: "lp-frozen-contact", placeholder: "https://… / mailto:…" }} /></label>
        </div>
        <p className="text-xs text-mute">{t('loginPage.frozen_msg')}</p>
      </fieldset>
    </>
  );
}

/** Up to 6 background images (the same image store and limits as the workspace logo): upload into a slot, show or hide. Hide never deletes. */
function BackgroundSlots({ cur, ro }: { cur: LoginPage; ro: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const put = usePutLoginBackground(), en = useSetLoginBackgroundEnabled();
  const [pending, setPending] = useState<{ slot: number; file?: File; enabled?: boolean } | null>(null);
  const inputs = useRef<Record<number, HTMLInputElement | null>>({});
  const by = new Map(cur.bg_slots.map((s) => [s.slot, s]));
  const busy = put.isPending || en.isPending;
  const err = put.isError ? errText(put.error, t) : en.isError ? errText(en.error, t) : null;
  return (
    <div className="space-y-2" data-testid="lp-bg-slots">
      <p className="text-xs text-mute">{t('loginPage.bg_slots_note')}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((n) => {
          const s = by.get(n);
          return (
            <div key={n} className="rounded-md border border-line p-2 text-sm" data-testid={`lp-slot-${n}`}>
              <p className="font-semibold">{t('loginPage.slot', { n })}</p>
              {s && <p className="text-xs text-mute" data-testid={`lp-slot-${n}-state`}>{s.enabled ? t('loginPage.slot_shown') : t('loginPage.slot_hidden')}</p>}
              {s && <img alt="" className="my-1 h-16 w-full rounded object-cover" src={`/api/v1/settings/login-page/background/${n}?v=${s.version}`} />}
              <input ref={(el) => { inputs.current[n] = el; }} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="sr-only" data-testid={`lp-slot-${n}-file`} disabled={ro}
                aria-label={t('loginPage.slot_upload', { n })} onChange={(e) => { const f = e.target.files?.[0]; if (f) setPending({ slot: n, file: f }); e.target.value = ''; }} />
              <div className="flex flex-wrap gap-1">
                <button type="button" className="btn gap-1" disabled={ro} data-testid={`lp-slot-${n}-upload`} onClick={() => inputs.current[n]?.click()}><ImagePlus size={14} aria-hidden />{s ? t('loginPage.slot_replace') : t('loginPage.slot_add')}</button>
                {s && <button type="button" className="btn" disabled={ro} data-testid={`lp-slot-${n}-toggle`} onClick={() => setPending({ slot: n, enabled: !s.enabled })}>{s.enabled ? t('loginPage.slot_hide') : t('loginPage.slot_show')}</button>}
              </div>
            </div>);
        })}
      </div>
      {pending && (
        <FormDialog open onClose={() => { setPending(null); put.reset(); en.reset(); }} testid="lp-slot-dialog" title={t('loginPage.bg')} busy={busy} error={err}
          onSubmit={(reason) => {
            const done = () => { toast(t('settings.audited')); setPending(null); };
            if (pending.file) put.mutate({ slot: pending.slot, version: by.get(pending.slot)?.version, file: pending.file, reason }, { onSuccess: done });
            else en.mutate({ slot: pending.slot, version: by.get(pending.slot)!.version, enabled: !!pending.enabled, reason }, { onSuccess: done });
          }}>
          <p className="text-sm text-mute">{pending.file ? t('loginPage.slot_confirm_upload', { n: pending.slot, name: pending.file.name }) : t('loginPage.slot_confirm_toggle', { n: pending.slot })}</p>
        </FormDialog>
      )}
    </div>
  );
}

/** The preview of the sign-in shell with the unsaved draft, on a desktop or a phone width, light or dark, English or Arabic. Saves nothing. */
export function LoginPreviewDialog({ draft, cur, onClose }: { draft: LoginPagePublic; cur: LoginPage; onClose: () => void }) {
  const { t } = useTranslation();
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [lng, setLng] = useState<'en' | 'ar'>('en');
  const inst = i18n.cloneInstance({ lng });
  const cfg: LoginPagePublic = { ...draft, bg_images: draft.bg_mode === 'images' ? cur.bg_slots.filter((s) => s.enabled).map(({ slot, version, mime }) => ({ slot, version, mime })) : [] };
  const seg = <T extends string>(name: string, val: T, set: (x: T) => void, opts: readonly T[], label: (x: T) => string) => (
    <div className="flex gap-1" role="radiogroup" aria-label={name}>
      {opts.map((o) => (
        <label key={o} className={`chip cursor-pointer border ${val === o ? 'border-accent bg-accentSoft text-accentText' : 'border-line bg-card text-mute'}`} data-testid={`lp-prev-${name}-${o}`}>
          <PlainInput type="radio" code="field" value={(val === o) ? 'true' : ''} onChange={() => set(o)} extra={{ name: `lp-prev-${name}`, className: "sr-only" }} />{label(o)}
        </label>))}
    </div>);
  return (
    <FormDialog open onClose={onClose} testid="lp-preview" title={t("loginPage.preview")} withReason={false} submitLabel={t("common.close")} onSubmit={onClose} wide>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-3">
          {seg('device', device, setDevice, ['desktop', 'mobile'] as const, (x) => t(`loginPage.prev_${x}`))}
          {seg('theme', theme, setTheme, ['light', 'dark'] as const, (x) => t(`loginPage.prev_${x}`))}
          {seg('lang', lng, setLng, ['en', 'ar'] as const, (x) => (x === 'en' ? 'English' : 'العربية'))}
        </div>
        <p className="text-xs text-mute">{t('loginPage.preview_note')}</p>
        <div className="mx-auto overflow-auto rounded-md border border-line" style={{ width: device === 'mobile' ? 390 : '100%', maxHeight: 560 }}>
          <div className="login-preview bg-bg text-ink" data-device={device} data-testid="lp-prev-frame" {...(theme === 'dark' ? { 'data-theme': 'dark' } : {})} dir={lng === 'ar' ? 'rtl' : 'ltr'} lang={lng}>
            <I18nextProvider i18n={inst}>
              <LoginPreviewFlag.Provider value>
                <LoginCfgOverride.Provider value={cfg}>
                  <AuthShell><div className="card space-y-2 p-6" data-testid="lp-prev-card"><p className="font-bold">{inst.t('loginPage.prev_card')}</p><div className="input h-9" /><div className="input h-9" /></div></AuthShell>
                </LoginCfgOverride.Provider>
              </LoginPreviewFlag.Provider>
            </I18nextProvider>
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

