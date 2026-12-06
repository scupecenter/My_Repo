import * as Dialog from '@radix-ui/react-dialog';
import { LifeBuoy, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useSubmitTicket, useSupportModule, type TicketContext } from '@/api/support';
import { useMe } from '@/api/hooks';
import type { SupportTicketCategory } from '@/api/types';
import { lastClientError, shrinkImage } from '@/lib/clientError';
import { errText } from './FormDialog';
import { useToast } from './Toast';

export const TICKET_CATEGORIES: SupportTicketCategory[] = ['bug', 'data_error', 'access', 'slow', 'suggestion'];

/** What the system already knows about where the person is: the page, the register and the record when the address names them. */
export function pageContext(path: string, href: string): Pick<TicketContext, 'page_url' | 'register_key' | 'record_id'> {
  const m = /^\/registers\/([a-z][a-z_]{1,30})(?:\/records\/([^/?#]+))?/.exec(path);
  return { page_url: href.slice(0, 500), ...(m ? { register_key: m[1] } : {}), ...(m?.[2] ? { record_id: decodeURIComponent(m[2]).slice(0, 60) } : {}) };
}

export interface ReportPrefill { category?: SupportTicketCategory; text?: string; clientErrorId?: string }

/** The report form: category, text, optional screenshot. The context is captured, not typed. Works on a phone (full width, large targets). */
export function ReportProblemDialog({ open, onClose, prefill }: { open: boolean; onClose: () => void; prefill?: ReportPrefill }) {
  const { t } = useTranslation();
  const toast = useToast();
  const loc = useLocation();
  const me = useMe(true);
  const submit = useSubmitTicket();
  const [category, setCategory] = useState<SupportTicketCategory>(prefill?.category ?? 'bug');
  const [text, setText] = useState(prefill?.text ?? '');
  const [file, setFile] = useState<Blob | null>(null);
  const [fileErr, setFileErr] = useState(false);
  const errId = prefill?.clientErrorId ?? lastClientError()?.id;
  const short = text.trim().length < 3;
  const role = me.data?.is_system_admin ? 'System Admin' : me.data?.assignments?.[0]?.role.name_en;
  const pick = async (f: File | undefined) => {
    setFileErr(false);
    if (!f) { setFile(null); return; }
    try { setFile(await shrinkImage(f)); } catch { setFile(null); setFileErr(true); }
  };
  const send = () => {
    if (short) return;
    const context: TicketContext = { ...pageContext(loc.pathname, window.location.href), ...(role ? { role } : {}), browser: navigator.userAgent.slice(0, 300), ...(errId ? { client_error_id: errId } : {}) };
    submit.mutate({ category, text: text.trim(), context, file }, { onSuccess: () => { toast(t('support.sent')); setText(''); setFile(null); onClose(); } });
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid="support-dialog" aria-describedby={undefined} className="card fixed inset-x-0 bottom-0 z-[80] mx-auto max-h-[92vh] w-full space-y-3 overflow-y-auto rounded-b-none p-4 sm:bottom-auto sm:top-[6vh] sm:w-[min(560px,94vw)] sm:rounded-b-lg">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{t('support.title')}</Dialog.Title>
            <Dialog.Close asChild><button type="button" className="btn min-h-11 min-w-11 px-2" aria-label={t('common.close')} data-testid="support-close"><X size={16} /></button></Dialog.Close>
          </div>
          <p className="text-sm text-mute">{t('support.note')}</p>
          <div>
            <label htmlFor="support-category" className="text-sm font-semibold">{t('support.category')}</label>
            <select id="support-category" className="input mt-1 min-h-11 w-full" data-testid="support-category" value={category} onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}>
              {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{t(`support.cat_${c}`)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="support-text" className="text-sm font-semibold">{t('support.text')}</label>
            <textarea id="support-text" className="input mt-1 min-h-28 w-full" data-testid="support-text" maxLength={5000} value={text} aria-invalid={text.length > 0 && short} onChange={(e) => setText(e.target.value)} />
          </div>
          <div>
            <label htmlFor="support-file" className="text-sm font-semibold">{t('support.screenshot')}</label>
            <input id="support-file" type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" data-testid="support-file" onChange={(e) => void pick(e.target.files?.[0])} />
            {file && <p className="mt-1 text-xs text-mute" data-testid="support-file-ok">{t('support.screenshot_ready', { kb: Math.round(file.size / 1024) })}</p>}
            {fileErr && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="support-file-err">{t('support.screenshot_failed')}</p>}
          </div>
          <p className="text-xs text-mute" data-testid="support-context">{t('support.context_note')}{errId ? ` ${t('support.error_id', { id: errId })}` : ''}</p>
          {submit.isError && <p role="alert" className="text-sm text-lateInk" data-testid="support-error">{errText(submit.error, t)}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn min-h-11" onClick={onClose}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-accent min-h-11" data-testid="support-send" disabled={short || submit.isPending} onClick={send}>{t('support.send')}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The "Report a problem" button of the top bar. Shown only while the module is ON. */
export function ReportProblemButton({ prefill, label, testId = 'topbar-report' }: { prefill?: ReportPrefill; label?: boolean; testId?: string }) {
  const { t } = useTranslation();
  const mod = useSupportModule();
  const [open, setOpen] = useState(false);
  if (mod.data?.enabled !== true) return null;
  return (
    <>
      <button type="button" className="btn min-h-11 min-w-11" data-testid={testId} aria-label={t('support.report')} title={t('support.report')} onClick={() => setOpen(true)}>
        <LifeBuoy size={16} aria-hidden />{label && <span>{t('support.report')}</span>}
      </button>
      {open && <ReportProblemDialog open onClose={() => setOpen(false)} prefill={prefill} />}
    </>
  );
}
