import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Same Site ID after cancellation: shown when withdrawing a Cancellation would bring back a site whose Site ID an active site now holds. The two ways out are named; the restore itself stays refused by the server. */
export function SiteIdRestoreWarning({ code, activeSiteId, canChangeCode, onChangeCode }: { code: string; activeSiteId?: string; canChangeCode: boolean; onChangeCode?: () => void }) {
  const { t } = useTranslation();
  return (
    <section role="alert" className="rounded-md border border-line bg-lateBg p-3 text-sm text-lateInk" data-testid="restore-code-clash">
      <h3 className="flex items-center gap-1 font-semibold"><TriangleAlert size={14} aria-hidden />{t('siteIdRestore.title')}</h3>
      <p className="mt-1">{t('siteIdRestore.body', { code })}</p>
      <ul className="mt-1 list-disc ps-5">
        <li>{t('siteIdRestore.option_change')}</li>
        <li>{t('siteIdRestore.option_leave')}</li>
      </ul>
      {activeSiteId && <p className="mt-1 text-xs mono" dir="ltr" data-testid="restore-code-clash-site">{activeSiteId}</p>}
      {canChangeCode ? (
        <button type="button" className="btn mt-2" data-testid="restore-change-code" onClick={onChangeCode}>{t('siteIdRestore.change_button')}</button>
      ) : (
        <p className="mt-2 text-xs" data-testid="restore-change-code-denied">{t('siteIdRestore.ask_admin')}</p>
      )}
    </section>
  );
}

/** The note shown while a new site is added with a Site ID that a cancelled site holds. Never a block. */
export function CancelledCodeNote({ code }: { code: string }) {
  const { t } = useTranslation();
  return <p className="text-xs text-mute" role="status" data-testid="cancelled-code-note">{t('siteIdRestore.note_cancelled_exists', { code })}</p>;
}
