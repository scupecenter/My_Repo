import { useState } from 'react';

import { useTranslation } from 'react-i18next';

import { generateVapidKeyPair, type VapidKeyPair } from './vapidKeygen';

/**
 * Settings > Alerts > Web push: generate a fresh VAPID key pair (audit gap #6). The pair is generated in
 * the admin's browser with Web Crypto and handed to the entry fields below through onGenerated: the public
 * key fills its field and the private key fills the write-only field, so saving stores it sealed. Nothing
 * is copied to a server file and no restart is needed; entering the subject, switching on and saving
 * activates web push. The caller keeps it disabled until the stored settings have loaded, so a stored
 * pair can never be replaced without the confirmation below during the load race.
 */
export function VapidKeyGenerator({ onGenerated, hasExisting, disabled = false }: { onGenerated: (pair: VapidKeyPair) => void; hasExisting: boolean; disabled?: boolean }) {
  const { t } = useTranslation();

  const [generated, setGenerated] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await generateVapidKeyPair();
      setGenerated(true);
      setConfirming(false);
      onGenerated(p);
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

      {confirming && <p className="text-xs text-danger" data-testid="wps-generate-confirm">{t('vapidgen.replace_note')}</p>}

      <button className="btn" data-testid="wps-generate-btn" disabled={busy || disabled}
        onClick={() => { if (disabled) return; if ((generated || hasExisting) && !confirming) { setConfirming(true); return; } void generate(); }}>
        {busy ? t('vapidgen.generating') : generated || confirming ? t('vapidgen.regenerate') : t('vapidgen.generate')}
      </button>

      {error && <p className="text-xs text-danger" data-testid="wps-generate-error">{error}</p>}

      {generated && (
        <div className="text-sm" data-testid="wps-generated">
          <p className="font-semibold">{t('vapidgen.generated_ok')}</p>

          <p className="text-xs text-mute">{t('vapidgen.activation')}</p>
        </div>
      )}
    </fieldset>
  );
}
