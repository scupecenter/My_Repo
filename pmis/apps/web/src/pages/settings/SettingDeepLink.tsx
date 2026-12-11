import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useToast } from '@/components/Toast';
import { buildSettingDeepLink, parseSettingHash, settingCopyTestId, settingRowSelector } from './settingsDeepLink';

/**
 * The copy-link button of one setting row (C2-1). It copies the absolute deep link
 * (`/admin/settings/<group>/<section>#setting:<key>`) of the row. The button is the
 * per-row integration point: every setting row renders it with its own group, section
 * and key, and the hook below opens the link it copies.
 */
export function CopySettingLinkButton({ group, section, settingKey }: { group: string; section: string; settingKey?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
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
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      type="button"
      className="btn px-2 py-1 text-xs"
      data-testid={settingKey ? settingCopyTestId(settingKey) : 'setting-copy-link-section'}
      aria-label={t(settingKey ? 'settingsDeepLink.copy' : 'settingsDeepLink.copySection')}
      onClick={() => void copy()}
    >
      {copied ? t('settingsDeepLink.copied') : t(settingKey ? 'settingsDeepLink.copy' : 'settingsDeepLink.copySection')}
    </button>
  );
}

/**
 * A deep link to a setting the caller's role may not view. It names no setting and
 * shows no value: only that the setting is not available to this role, so the link
 * itself cannot leak a hidden setting.
 */
export function SettingNoAccess() {
  const { t } = useTranslation();
  return (
    <p className="card p-4 text-mute" data-testid="setting-no-access">
      {t('settingsDeepLink.noAccess')} {t('settingsDeepLink.noAccessNote')}
    </p>
  );
}

/**
 * Opens a deep link to one setting (C2-1): when the URL carries `#setting:<key>`, scroll
 * to the row with that key and highlight it once, then clear the highlight. When the
 * row is not on the page yet (a row renders after its data loads) it retries briefly.
 * When no row carries the key — rows arrive with S2-2, the shared row — the section
 * container (`[data-settings-section]`) is the target instead, so the link still lands
 * on the right section. With reduced motion there is no smooth scroll and no animation,
 * only a static outline that clears. The highlight is one pulse: it appears once and
 * clears, it never repeats. On mobile the sidebar collapses: this hook fires the
 * `settings:deep-link-open` event the sidebar (S2-4) listens for; until the sidebar
 * lands the event has no listener and the link still opens the setting.
 */
export function useSettingDeepLink() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    const key = parseSettingHash(hash);
    if (!key) return;
    window.dispatchEvent(new CustomEvent('settings:deep-link-open', { detail: { key } }));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let timer = 0;
    let tries = 0;
    const open = () => {
      const row = document.querySelector<HTMLElement>(settingRowSelector(key));
      const target = row ?? document.querySelector<HTMLElement>('[data-settings-section]');
      if (!target) {
        // The section is still mounting: retry briefly, then give up silently.
        if (tries < 4) {
          tries += 1;
          timer = window.setTimeout(open, 250);
        }
        return;
      }
      target.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      const prev = target.style.outline;
      const prevOffset = target.style.outlineOffset;
      target.style.outline = '2px solid var(--accent)';
      target.style.outlineOffset = '2px';
      timer = window.setTimeout(() => {
        target.style.outline = prev;
        target.style.outlineOffset = prevOffset;
      }, reduced ? 4000 : 2500);
    };
    open();
    return () => window.clearTimeout(timer);
  }, [hash, pathname]);
}
