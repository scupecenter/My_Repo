import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { Lock } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { usePutUiLogo, useSetUiIdentity, useSetUiProductName, useUiProductName, useSetUiLogoDisplay, useSetUiLogoEnabled, useUiIdentity } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { BRAND_SWATCHES, BRANDS, type Brand, type BrandSwatch } from '@/lib/brands';
import { APPEARANCE_OPTIONS, type Appearance, type AppearanceKey } from '@/lib/appearance';
import { fmtDateTime } from '@/lib/time';
import { API_BASE } from '@/api/client';
import { QueryFallback } from '@/components/States';
import { PlainInput, PlainFile } from '@/components/fieldTypeLibrary';
import { DEFAULT_PRODUCT_NAME } from '@/lib/useProductName';

/** 0920: the product name of the browser tab title and the app manifest: one organization label, edited with a reason (audited). */
function ProductNameCard({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useUiProductName(), set = useSetUiProductName();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="identity-product-loading" />;
  const cur = q.data;
  const v = draft ?? cur.name;
  const clean = v.trim();
  const valid = clean.length >= 2 && clean.length <= 60;
  const dirty = clean !== cur.name;
  return (
    <fieldset data-testid="identity-product">
      <legend className="mb-1 text-sm font-semibold">{t('identity.product_title')}</legend>
      <p className="mb-2 text-xs text-mute">{t('identity.product_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-80 max-w-full" data-testid="identity-product-name" value={v} maxLength={60} disabled={!canEdit}
          aria-label={t('identity.product_title')} onChange={(e) => setDraft(e.target.value)} />
        {canEdit && <button className="btn btn-accent" data-testid="identity-product-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
        {canEdit && !cur.is_default && <button className="btn" data-testid="identity-product-default" onClick={() => setDraft(DEFAULT_PRODUCT_NAME)}>{t('identity.product_default')}</button>}
      </div>
      {draft !== null && !valid && <p className="mt-1 text-xs text-lateInk" role="alert" data-testid="identity-product-invalid">{t('identity.product_invalid')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="identity-product-dialog" title={t('identity.product_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, name: clean, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="identity-product-confirm">{t('identity.product_confirm', { name: clean })}</p>
        </FormDialog>
      )}
    </fieldset>
  );
}

/**
 * Preview colours of the Carbon colour/identity profile, in its light form: plain surfaces, clear
 * borders and a blue accent. The profile itself is added by the design foundation; until a profile
 * carries its own swatch in BRAND_SWATCHES, its preview falls back to these colours, so a profile
 * listed from BRANDS never renders without a preview. Status colours are never part of a profile.
 */
export const CARBON_PREVIEW_SWATCH: BrandSwatch = {
  side: '#161616', sideInk: '#F4F4F4', sideMute: '#C6C6C6', sideSel: '#393939', sideActive: '#FFFFFF', sideMark: '#4589FF',
  accent: '#0F62FE', accentInk: '#FFFFFF', accentSoft: '#D0E2FF', accentText: '#0043CE',
  bg: '#F4F4F4', card: '#FFFFFF', line: '#E0E0E0', ink: '#161616', mute: '#525252',
};

/** The preview swatch of a profile, with the Carbon preview as the safe fallback for a profile whose own swatch has not landed yet. */
export function brandSwatch(brand: Brand): BrandSwatch {
  return (BRAND_SWATCHES as Partial<Record<Brand, BrandSwatch>>)[brand] ?? CARBON_PREVIEW_SWATCH;
}

/** A profile's name and description; a profile whose words have not landed yet still shows a clear name (Carbon keeps its own name). */
function brandLabel(t: TFunction, brand: Brand): string {
  return t(`brand.${brand}`, { defaultValue: (brand as string) === 'carbon' ? 'Carbon' : brand });
}
function brandDesc(t: TFunction, brand: Brand, ar: boolean): string {
  const fallback = (brand as string) === 'carbon'
    ? (ar ? 'Carbon للبيانات المؤسسية الكثيفة: جداول وقوائم وحقول واضحة بخط IBM Plex، وألوان الحالات تبقى كما هي.'
      : 'Carbon for dense enterprise data: clear tables, menus and fields in IBM Plex. Status colours stay as they are.')
    : '';
  return t(`brand.${brand}_desc`, { defaultValue: fallback });
}

/** A small picture of a design (its light tokens): a sidebar with an active entry, a page with a card, an accent button and a soft chip. */
export function BrandPreview({ brand }: { brand: Brand }) {
  const s = brandSwatch(brand);
  const bar = (w: string, c: string) => <span className="block h-1.5 rounded" style={{ width: w, background: c }} />;
  return (
    <div aria-hidden className="flex h-24 overflow-hidden rounded-md border border-line" data-testid={`identity-preview-${brand}`} dir="ltr">
      <div className="flex w-1/3 flex-col gap-1.5 p-2" style={{ background: s.side, borderInlineEnd: `1px solid ${s.line}` }}>
        {bar('70%', s.sideMute)}
        <span className="block rounded px-1 py-1" style={{ background: s.sideSel, borderInlineStart: `3px solid ${s.sideMark}` }}>{bar('80%', s.sideActive)}</span>
        {bar('60%', s.sideInk)}
        {bar('75%', s.sideInk)}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2" style={{ background: s.bg }}>
        <div className="flex flex-col gap-1 rounded p-1.5" style={{ background: s.card, border: `1px solid ${s.line}` }}>
          {bar('60%', s.ink)}
          {bar('40%', s.mute)}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="rounded px-2 py-0.5 text-[10px] font-semibold" style={{ background: s.accent, color: s.accentInk }}>Aa</span>
          <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: s.accentSoft, color: s.accentText }}>Aa</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Settings, Identity & themes (owner decision 2026-11-19, migration 0130, contract 0.15.41): the organization default design and whether users may choose their own.
 * Every signed-in user sees it; a System Admin or a delegate of settings edit for all regions changes it with a reason and a step-up (audited). The light/dark
 * theme stays a separate choice of each user, and the status colours never change with the design.
 */
export function Identity() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useUiIdentity(), set = useSetUiIdentity();
  const putLogo = usePutUiLogo(), setLogo = useSetUiLogoEnabled(), setDisplay = useSetUiLogoDisplay();
  const [display, setDisplayDraft] = useState<{ login: boolean; fav: boolean } | null>(null);
  const [draft, setDraft] = useState<{ brand: Brand; allow: boolean; defaults: Appearance } | null>(null);
  const [open, setOpen] = useState(false);
  const [logoDialog, setLogoDialog] = useState<'upload' | 'hide' | 'show' | null>(null);
  const logoFile = useRef<File | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="identity-loading" />;
  const cur = q.data;
  const v = draft ?? { brand: cur.default_brand, allow: cur.allow_user_choice, defaults: cur.defaults ?? {} };
  const dirty = v.brand !== cur.default_brand || v.allow !== cur.allow_user_choice || JSON.stringify(v.defaults) !== JSON.stringify(cur.defaults ?? {});
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-4 p-4" data-testid="page-identity-settings">
      <div>
        <h2 className="font-bold">{t('identity.title')}</h2>
        <SaveModelNote model="button" />
        <p className="text-sm text-mute">{t('identity.note')}</p>
      </div>
      <ProductNameCard canEdit={!ro} />
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t('identity.default')}</legend>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label={t('identity.default')}>
          {BRANDS.map((b) => {
            const on = v.brand === b;
            return (
              <label key={b} data-testid={`identity-card-${b}`} data-selected={on || undefined}
                className={`card sui-profile-card flex cursor-pointer flex-col gap-2 p-3 ${on ? 'ring-2 ring-accent' : ''} ${ro ? 'cursor-default' : ''}`}>
                <BrandPreview brand={b} />
                <span className="flex items-center gap-2">
                  <input type="radio" name="identity-default" value={b} checked={on} disabled={ro} data-testid={`identity-default-${b}`}
                    onChange={() => setDraft({ ...v, brand: b })} />
                  <span className="font-semibold">{brandLabel(t, b)}</span>
                  <PlainInput type="radio" code="field" value={(on) ? 'true' : ''} onChange={() => setDraft({ ...v, brand: b })} disabled={ro} extra={{ name: "identity-default", testid: `identity-default-${b}` }} />
                  <span className="font-semibold">{t(`brand.${b}`)}</span>
                  {b === cur.default_brand && <span className="chip bg-accentSoft text-accentText" data-testid={`identity-current-${b}`}>{t('identity.in_force')}</span>}
                </span>
                <span className="text-xs text-mute">{brandDesc(t, b, ar)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('identity.defaults_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('identity.defaults_note')}</p>
        <div className="sui-menu-list" data-testid="identity-defaults">
          {(Object.keys(APPEARANCE_OPTIONS) as AppearanceKey[]).map((k) => (
            <label key={k} className="sui-menu-row text-sm font-semibold" data-dimension={k}><span>{t(`appearance.dim.${k}`)}</span>
              <select className="input sui-menu-select font-normal" data-testid={`identity-def-${k}`} disabled={ro}
                value={v.defaults[k] ?? ''} onChange={(e) => setDraft({ ...v, defaults: { ...v.defaults, [k]: e.target.value === '' ? undefined : e.target.value } })}>
                <option value="">{t('identity.defaults_builtin', { name: t(`appearance.opt.${k}.standard`) })}</option>
                {APPEARANCE_OPTIONS[k].map((opt) => <option key={opt} value={opt}>{t(`appearance.opt.${k}.${opt}`)}</option>)}
              </select>
            </label>
          ))}
        </div>
      </fieldset>
      <SwitchRow label={t('identity.allow')} hint={t(v.allow ? 'identity.allow_on' : 'identity.allow_off')} checked={v.allow} disabled={ro} testid="identity-allow" onChange={(on) => setDraft({ ...v, allow: on })} />
      <label className="flex items-start gap-2 text-sm">
        <PlainInput type="yes_no" code="identity-allow" value={(v.allow) ? 'true' : ''} onChange={(nv) => setDraft({ ...v, allow: (nv === 'true') })} disabled={ro} extra={{ className: "mt-1", testid: "identity-allow" }} />
        <span><span className="font-semibold">{t('identity.allow')}</span><span className="block text-xs text-mute">{t(v.allow ? 'identity.allow_on' : 'identity.allow_off')}</span></span>
      </label>
      <fieldset data-testid="identity-logo">
        <legend className="mb-1 text-sm font-semibold">{t('identity.logo_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('identity.logo_note')}</p>
        <div className="flex flex-wrap items-center gap-3">
          {cur.logo
            ? <img src={`${API_BASE}/ui/assets/logo?v=${cur.logo.version}`} alt={t('identity.logo_alt')} data-testid="identity-logo-preview" className="h-10 w-10 rounded-md border border-line object-contain" />
            : <span className="grid h-10 w-10 place-items-center rounded-md bg-accent text-accentInk" data-testid="identity-logo-badge">G</span>}
          <span className="text-sm text-mute" data-testid="identity-logo-state">
            {!cur.logo ? t('identity.logo_none') : cur.logo.enabled ? (cur.logo.updated_by && cur.logo.updated_at ? t('identity.logo_updated', { name: cur.logo.updated_by.display_name, when: fmtDateTime(cur.logo.updated_at, ar ? 'ar' : 'en') }) : '') : t('identity.logo_hidden')}
          </span>
          {!ro && (
            <>
              <label className="btn" data-testid="identity-logo-choose">
                {cur.logo ? t('identity.logo_replace') : t('identity.logo_upload')}
                <PlainFile onFile={(f, reset) => { if (f) { logoFile.current = f; setLogoDialog('upload'); } reset(); }} extra={{ accept: "image/png,image/jpeg,image/svg+xml,image/webp", className: "hidden", testid: "identity-logo-file" }} />
              </label>
              {cur.logo?.enabled && <button className="btn" data-testid="identity-logo-hide" onClick={() => setLogoDialog('hide')}>{t('identity.logo_hide')}</button>}
              {cur.logo && !cur.logo.enabled && <button className="btn" data-testid="identity-logo-show" onClick={() => setLogoDialog('show')}>{t('identity.logo_show')}</button>}
            </>
          )}
        </div>
        {cur.logo && (
          <div className="mt-3 space-y-1" data-testid="identity-logo-public">
            <p className="text-xs text-mute">{t('identity.logo_public_note')}</p>
            <SwitchRow label={t('identity.logo_login')} checked={cur.logo.show_on_login} disabled={ro || !cur.logo.enabled} testid="identity-logo-login" onChange={(on) => setDisplayDraft({ login: on, fav: cur.logo!.use_as_favicon })} />
            <SwitchRow label={t('identity.logo_favicon')} checked={cur.logo.use_as_favicon} disabled={ro || !cur.logo.enabled} testid="identity-logo-favicon" onChange={(on) => setDisplayDraft({ login: cur.logo!.show_on_login, fav: on })} />
            <label className="flex items-center gap-2 text-sm">
              <PlainInput type="yes_no" code="identity-logo-login" value={(cur.logo.show_on_login) ? 'true' : ''} onChange={(nv) => setDisplayDraft({ login: (nv === 'true'), fav: cur.logo!.use_as_favicon })} disabled={ro || !cur.logo.enabled} extra={{ testid: "identity-logo-login" }} />
              {t('identity.logo_login')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <PlainInput type="yes_no" code="identity-logo-favicon" value={(cur.logo.use_as_favicon) ? 'true' : ''} onChange={(nv) => setDisplayDraft({ login: cur.logo!.show_on_login, fav: (nv === 'true') })} disabled={ro || !cur.logo.enabled} extra={{ testid: "identity-logo-favicon" }} />
              {t('identity.logo_favicon')}
            </label>
            {!cur.logo.enabled && <p className="text-xs text-mute" data-testid="identity-logo-public-off">{t('identity.logo_public_off')}</p>}
          </div>
        )}
      </fieldset>
      <div className="rounded-md bg-card2 p-3 text-sm" data-testid="identity-status-locked">
        <p className="mb-2 flex items-center gap-1 font-semibold"><Lock size={14} aria-hidden />{t('identity.status_locked')}</p>
        <div className="flex flex-wrap gap-2">
          <span className="chip bg-state-done-bg text-state-done-fg">{t('identity.st_done')}</span>
          <span className="chip bg-state-progress-bg text-state-progress-fg">{t('identity.st_progress')}</span>
          <span className="chip bg-state-late-bg text-state-late-fg">{t('identity.st_late')}</span>
          <span className="chip bg-state-locked-bg text-state-locked-fg">{t('identity.st_locked')}</span>
          <span className="chip bg-state-na-bg text-state-na-fg">{t('identity.st_na')}</span>
          <span className="chip bg-state-planned-bg text-state-planned-fg">{t('identity.st_planned')}</span>
        </div>
        <p className="mt-2 text-xs text-mute">{t('identity.status_locked_note')}</p>
      </div>
      <p className="text-xs text-mute" data-testid="identity-updated">
        {cur.updated_by && cur.updated_at
          ? t('identity.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') })
          : t('identity.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="identity-readonly">{t('identity.readonly')}</p>
        : <button className="btn btn-accent" data-testid="identity-save" data-sui-save="" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, default_brand: v.brand, allow_user_choice: v.allow, defaults: v.defaults, reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="identity-dialog" title={t('identity.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, default_brand: v.brand, allow_user_choice: v.allow, defaults: v.defaults, reason },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="identity-confirm">
            {t('identity.confirm', { name: brandLabel(t, v.brand), choice: t(v.allow ? 'identity.choice_on' : 'identity.choice_off') })}
          </p>
        </FormDialog>
      )}
      {logoDialog === 'upload' && (
        <FormDialog open onClose={() => setLogoDialog(null)} testid="identity-logo-dialog" title={t('identity.logo_title')} busy={putLogo.isPending} error={putLogo.isError ? errText(putLogo.error, t) : null}
          onSubmit={(reason) => { const f = logoFile.current; if (!f) return; putLogo.mutate({ file: f, reason, version: cur.logo?.version ?? null },
            { onSuccess: () => { toast(t('settings.audited')); setLogoDialog(null); logoFile.current = null; } }); }}>
          <p className="text-sm text-mute" data-testid="identity-logo-confirm-upload">{t('identity.logo_confirm_upload')}</p>
        </FormDialog>
      )}
      {display && cur.logo && (
        <FormDialog open onClose={() => setDisplayDraft(null)} testid="identity-logo-display-dialog" title={t('identity.logo_title')} busy={setDisplay.isPending} error={setDisplay.isError ? errText(setDisplay.error, t) : null}
          onSubmit={(reason) => setDisplay.mutate({ version: cur.logo!.version, show_on_login: display.login, use_as_favicon: display.fav, reason },
            { onSuccess: () => { toast(t('settings.audited')); setDisplayDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="identity-logo-confirm-display">{t(display.login || display.fav ? 'identity.logo_confirm_public_on' : 'identity.logo_confirm_public_off')}</p>
        </FormDialog>
      )}
      {(logoDialog === 'hide' || logoDialog === 'show') && cur.logo && (
        <FormDialog open onClose={() => setLogoDialog(null)} testid="identity-logo-dialog" title={t('identity.logo_title')} busy={setLogo.isPending} error={setLogo.isError ? errText(setLogo.error, t) : null}
          onSubmit={(reason) => setLogo.mutate({ version: cur.logo!.version, enabled: logoDialog === 'show', reason },
            { onSuccess: () => { toast(t('settings.audited')); setLogoDialog(null); } })}>
          <p className="text-sm text-mute" data-testid="identity-logo-confirm-toggle">{t(logoDialog === 'show' ? 'identity.logo_confirm_show' : 'identity.logo_confirm_hide')}</p>
        </FormDialog>
      )}
    </section>
  );
}
