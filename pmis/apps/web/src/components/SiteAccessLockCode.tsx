import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRevealLockCode, useSetLockCode, type LockCodeState } from '@/api/siteAccessLockCode';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';

/**
 * Site Access lock code (migration 8101): ciphertext only, as v<key_version>:<base64>. The plaintext
 * is never typed here, sent, stored or logged. Writing and revealing need a step-up (the API asks)
 * and a reason, and are audited. The feature is off until Settings > Security > Locks enables it.
 */
export function SiteAccessLockCode({ recordId }: { recordId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const setCode = useSetLockCode(recordId);
  const reveal = useRevealLockCode(recordId);
  const [ciphertext, setCiphertext] = useState('');
  const [keyVersion, setKeyVersion] = useState(1);
  const [mode, setMode] = useState<'set' | 'reveal' | null>(null);
  const [shown, setShown] = useState<LockCodeState | null>(null);
  const errs = fieldErrors(setCode.error ?? reveal.error);
  const valid = new RegExp(`^v${keyVersion}:[A-Za-z0-9+/=_-]{16,}$`).test(ciphertext.trim());
  return (
    <section className="space-y-3 rounded-md border border-line p-3" data-testid="site-access-lock-code" aria-label={t('lockCode.title')}>
      <div>
        <h3 className="font-semibold">{t('lockCode.title')}</h3>
        <p className="text-sm text-mute">{t('lockCode.note')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="text-sm">{t('lockCode.ciphertext')}
          <input className="input mt-1" dir="ltr" autoComplete="off" data-testid="lock-code-ciphertext" value={ciphertext}
            onChange={(e) => setCiphertext(e.target.value)} placeholder="v1:…" />
        </label>
        <label className="text-sm">{t('lockCode.key_version')}
          <input className="input mt-1" type="number" min={1} max={1000} data-testid="lock-code-key-version" value={keyVersion}
            onChange={(e) => setKeyVersion(Number(e.target.value))} />
        </label>
      </div>
      {ciphertext !== '' && !valid && <p role="alert" className="text-sm text-lateInk" data-testid="lock-code-bad">{t('lockCode.bad')}</p>}
      {Object.entries(errs).map(([path, code]) => (
        <p key={path} role="alert" className="text-sm text-lateInk" data-testid={`lock-code-err${path.replaceAll('/', '-')}`}>{code}</p>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent" data-testid="lock-code-save" disabled={!valid} onClick={() => setMode('set')}>{t('lockCode.save')}</button>
        <button type="button" className="btn" data-testid="lock-code-reveal" onClick={() => setMode('reveal')}>{t('lockCode.reveal')}</button>
        {shown && <button type="button" className="btn" data-testid="lock-code-hide" onClick={() => setShown(null)}>{t('lockCode.hide')}</button>}
      </div>
      {shown && (
        <p className="break-all rounded-md bg-card2 p-2 text-sm" dir="ltr" data-testid="lock-code-shown">
          {shown.present ? shown.ciphertext : t('lockCode.absent')}
        </p>
      )}
      {mode && (
        <FormDialog open onClose={() => setMode(null)} testid="lock-code-dialog" title={t('lockCode.title')}
          busy={setCode.isPending || reveal.isPending}
          error={(setCode.isError || reveal.isError) && !Object.keys(errs).length ? errText(setCode.error ?? reveal.error, t) : null}
          onSubmit={(reason) => {
            if (mode === 'set') {
              setCode.mutate({ ciphertext: ciphertext.trim(), key_version: keyVersion, reason },
                { onSuccess: () => { setMode(null); setCiphertext(''); toast(t('settings.audited')); } });
            } else {
              reveal.mutate({ reason }, { onSuccess: (r) => { setMode(null); setShown(r); } });
            }
          }} />
      )}
    </section>
  );
}
