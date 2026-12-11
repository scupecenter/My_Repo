import { useState } from 'react';

import { useTranslation } from 'react-i18next';

import { generateVapidKeyPair, type VapidKeyPair } from './vapidKeygen';

/**
 * Settings > Alerts > Web push: generate a fresh VAPID key pair (audit gap #6). The pair is generated in
 * the admin's browser with Web Crypto and never leaves this page: it is never sent to the server and never
 * stored. The admin copies it into the server environment file (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, plus
 * VAPID_SUBJECT) and web push stays dormant until all three exist there.
 *
 * Entry, validation and Check on this page are open PR #3889. Until #3889 merges, the generated pair is
 * shown here as the environment lines to copy; after #3889 merges, this component's `onGenerated` is wired
 * to fill its entry fields instead.
 */
export function VapidKeyGenerator({ onGenerated }: { onGenerated?: (pair: VapidKeyPair) => void }) {
  const { t } = useTranslation();

  const [pair, setPair] = useState<VapidKeyPair | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await generateVapidKeyPair();
      setPair(p);
      onGenerated?.(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('vapidgen.err_generate'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset className="card max-w-xl space-y-2 p-4" data-testid="wps-generate">
      <legend className="px-1 text-sm font-semibold">{t('vapidgen.title')}</legend>

      <p className="text-xs text-mute">{t('vapidgen.note')}</p>

      <p className="text-xs text-mute">{t('vapidgen.replace_note')}</p>

      <button className="btn" data-testid="wps-generate-btn" disabled={busy} onClick={() => void generate()}>
        {busy ? t('vapidgen.generating') : pair ? t('vapidgen.regenerate') : t('vapidgen.generate')}
      </button>

      {error && <p className="text-xs text-danger" data-testid="wps-generate-error">{error}</p>}

      {pair && (
        <div className="text-sm" data-testid="wps-generated">
          <p className="font-semibold">{t('vapidgen.generated_ok')}</p>

          <p className="text-xs text-mute">{t('vapidgen.activation')}</p>

          <ul className="mt-1 list-disc ps-5 text-xs text-mute">
            <li dir="ltr">VAPID_PUBLIC_KEY={pair.publicKey}</li>
            <li>VAPID_PRIVATE_KEY=••••••••</li>
          </ul>

          <label className="mt-2 block text-sm">{t('vapidgen.public_key')}
            <input className="input mt-1 w-full" dir="ltr" readOnly data-testid="wps-generated-public" value={pair.publicKey} autoComplete="off" />
          </label>

          <label className="mt-2 block text-sm">{t('vapidgen.private_key')}
            <input className="input mt-1 w-full" dir="ltr" type="password" readOnly data-testid="wps-generated-private" value={pair.privateKey} autoComplete="new-password" />
            <span className="text-xs text-mute">{t('vapidgen.private_key_hint')}</span>
          </label>
        </div>
      )}
    </fieldset>
  );
}
