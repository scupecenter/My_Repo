import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useToast } from '@/components/Toast';
import { buildSettingDeepLink, isPmoSettingKey, parseSettingHash, sectionSettingKey, settingCopyTestId, settingRowSelector } from './settingsDeepLink';

/**
 * The copy-link button of one setting row, or of a whole section when no
 * `settingKey` is given. It copies the absolute deep link
 * (`/admin/settings/<group>/<section>#setting:<key>`). Every setting row
 * renders it with its own group, section and key; the section frame renders
 * it for the section link, and the hook below opens the link it copies.
 */
export function CopySettingLinkButton({ group, section, settingKey }: { group: string; section: string | null; settingKey?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const url = `${window.location.origin}${buildSettingDeepLink(group, section, settingKey)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard without permission (or an old browser): select-and-copy instead.
      try {
        const el = document.createElement('textarea');
        el.value = url;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        // Best effort only; the toast still tells the user the link was prepared.
      }
    }
    setCopied(true);
    toast(t('settingsDeepLink.copied'));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };
  const key = settingKey ?? sectionSettingKey(group, section);
  return (
    <button
      type="button"
      className="btn px-2 py-1 text-xs"
      data-testid={settingKey ? settingCopyTestId(settingKey) : `setting-copy-link-section-${key.replace(/[^a-z0-9]+/gi, '-')}`}
      aria-label={t(settingKey ? 'settingsDeepLink.copy' : 'settingsDeepLink.copySection')}
      onClick={() => void copy()}
    >
      {copied ? t('settingsDeepLink.copied') : t(settingKey ? 'settingsDeepLink.copy' : 'settingsDeepLink.copySection')}
    </button>
  );
}

/**
 * A deep link to a setting the caller's role may not view. It names no
 * setting and shows no value: only that the setting is not available to
 * this role, so the link itself cannot leak a hidden setting.
 */
export function SettingNoAccess() {
  const { t } = useTranslation();
  return (
    <p className="card p-4 text-mute" role="alert" data-testid="setting-no-access">
      {t('settingsDeepLink.noAccess')} {t('settingsDeepLink.noAccessNote')}
    </p>
  );
}

/**
 * Opens a deep link to one setting: when the URL carries `#setting:<key>`,
 * scroll to the row with that key (`data-setting-key`) and highlight it
 * once, then clear the highlight. A row may render only after its data
 * loads, so the hook retries briefly for the row itself before falling
 * back to the section container (`[data-settings-section]`), so the link
 * still lands on the right section. With reduced motion there is no smooth
 * scroll and no animation, only a static outline that clears. The
 * highlight is one pulse: it appears once and clears, it never repeats.
 * On mobile the sidebar collapses: this hook fires the
 * `settings:deep-link-open` event for listeners that collapse it.
 */
export function useSettingDeepLink() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    const key = parseSettingHash(hash);
    if (!key) return undefined;
    window.dispatchEvent(new CustomEvent('settings:deep-link-open', { detail: { key, pmo: isPmoSettingKey(key) } }));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timers: number[] = [];
    let tries = 0;
    const highlight = (target: HTMLElement) => {
      target.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      const prev = target.style.outline;
      const prevOffset = target.style.outlineOffset;
      target.style.outline = '2px solid var(--accent)';
      target.style.outlineOffset = '2px';
      target.setAttribute('data-setting-highlighted', key);
      timers.push(window.setTimeout(() => {
        target.style.outline = prev;
        target.style.outlineOffset = prevOffset;
        target.removeAttribute('data-setting-highlighted');
      }, reduced ? 4000 : 2500));
    };
    const open = () => {
      const row = document.querySelector<HTMLElement>(settingRowSelector(key));
      if (row) { highlight(row); return; }
      // The row may still be loading: wait for it briefly, then land on the section.
      if (tries < 8) {
        tries += 1;
        timers.push(window.setTimeout(open, 250));
        return;
      }
      const section = document.querySelector<HTMLElement>('[data-settings-section]');
      if (section) highlight(section);
    };
    open();
    return () => { for (const id of timers) window.clearTimeout(id); };
  }, [hash, pathname]);
}
