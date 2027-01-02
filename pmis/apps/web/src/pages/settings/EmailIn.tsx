import { Mail } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEmailInDrafts, useEmailInSettings, useReviewEmailInDraft, useSetEmailInSettings } from '@/api/settings';
import type { EmailInDraft } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const STATUSES = ['pending', 'converted', 'discarded'] as const;

interface DraftState { enabled: boolean; token: string; allowlist: string; requireAuth: boolean }

/**
 * Settings > Security > Email-in (N-064; migration 0901, contract 0.15.901). The workspace's dedicated inbound address: a
 * mail gateway posts each accepted message with the shared token, and the message waits here as a review draft (never a
 * register record). Only allowlisted senders whose SPF and DKIM pass are accepted, and only while enabled (off by default).
 * A System Admin changes the door with a reason and a step-up (audited email_in_settings_update), discards a draft, or
 * creates the issue through the ordinary new-record form and marks the draft converted (audited email_in_draft_review).
 */
export function EmailInSettingsPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useEmailInSettings(), set = useSetEmailInSettings();
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>('pending');
  const [selected, setSelected] = useState<EmailInDraft | null>(null);
  const [reviewAction, setReviewAction] = useState<'converted' | 'discarded'>('discarded');
  const [recordId, setRecordId] = useState('');
  const drafts = useEmailInDrafts(status);
  const review = useReviewEmailInDraft();
  if (!q.data) return <QueryFallback queries={[q]} testid="emailin-loading" />;
  const cur = q.data;
  const v: DraftState = draft ?? { enabled: cur.enabled, token: '', allowlist: cur.allowlist.join('\n'), requireAuth: cur.require_auth_results };
  const dirty = draft !== null && (v.enabled !== cur.enabled || v.token !== '' || v.allowlist !== cur.allowlist.join('\n') || v.requireAuth !== cur.require_auth_results);
  const upd = (p: Partial<DraftState>) => setDraft({ ...v, ...p });
  const save = (reason: string, done?: (ok: boolean) => void) => {
    const allowlist = v.allowlist.split('\n').map((x) => x.trim()).filter(Boolean);
    set.mutate({ version: cur.version, enabled: v.enabled, token: v.token === '' ? null : v.token, allowlist, require_auth_results: v.requireAuth, reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  const ar = i18n.language === 'ar';
  const items = drafts.data?.items ?? [];
  const doReview = (note: string) => {
    if (!selected) return;
    review.mutate({ id: selected.id, action: reviewAction, note, record_id: reviewAction === 'converted' && recordId.trim() !== '' ? recordId.trim() : null },
      { onSuccess: () => { toast(t('settings.audited')); setSelected(null); setRecordId(''); } });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-email-in">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Mail size={16} aria-hidden />{t('emailin.title')}</h2>
        <p className="text-sm text-mute">{t('emailin.note')}</p>
      </div>
      <label aria-label={t('emailin.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="emailin-enabled" checked={v.enabled} onChange={(e) => upd({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('emailin.enabled')}</span><span className="block text-xs text-mute">{t('emailin.enabled_note')}</span></span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('emailin.token')}</span>
        <input type="password" className="input mt-1 w-full" data-testid="emailin-token" dir="ltr" autoComplete="new-password"
          placeholder={cur.has_token ? t('emailin.token_keep') : t('emailin.token_empty')} value={v.token} onChange={(e) => upd({ token: e.target.value })} />
        <span className="block text-xs text-mute">{t('emailin.token_note')}</span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('emailin.allowlist')}</span>
        <textarea className="input mt-1 w-full" rows={3} data-testid="emailin-allowlist" dir="ltr" value={v.allowlist} onChange={(e) => upd({ allowlist: e.target.value })} />
        <span className="block text-xs text-mute">{t('emailin.allowlist_note')}</span>
      </label>
      <label aria-label={t('emailin.authresults')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="emailin-authresults" checked={v.requireAuth} onChange={(e) => upd({ requireAuth: e.target.checked })} />
        <span><span className="font-semibold">{t('emailin.authresults')}</span><span className="block text-xs text-mute">{t('emailin.authresults_note')}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="emailin-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('emailin.never')}
      </p>
      <button type="button" className="btn btn-accent" data-testid="emailin-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('emailin.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="emailin-dialog" title={t('emailin.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="emailin-confirm">{t(v.enabled ? 'emailin.confirm_on' : 'emailin.confirm_off', { count: v.allowlist.split('\n').filter((x) => x.trim() !== '').length })}</p>
        </FormDialog>
      )}
      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t('emailin.drafts')}</h3>
          {STATUSES.map((k) => (
            <button type="button" key={k} className={`btn ${status === k ? 'btn-accent' : ''}`} data-testid={`emailin-filter-${k}`} onClick={() => setStatus(k)}>{t(`emailin.status_${k}`)}</button>
          ))}
          <button type="button" className={`btn ${status === null ? 'btn-accent' : ''}`} data-testid="emailin-filter-all" onClick={() => setStatus(null)}>{t('emailin.all')}</button>
        </div>
        {!drafts.data && <QueryFallback queries={[drafts]} testid="emailin-drafts-loading" />}
        {drafts.data && (
          items.length === 0
            ? <p className="text-sm text-mute" data-testid="emailin-empty">{t('emailin.empty')}</p>
            : <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="emailin-table">
                  <caption className="sr-only">{t('emailin.drafts')}</caption>
                  <thead><tr className="border-b border-line text-xs text-mute">
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_when')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_from')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_subject')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_auth')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_status')}</th>
                  </tr></thead>
                  <tbody>
                    {items.map((d) => (
                      <tr key={d.id} className="border-b border-line" data-testid={`emailin-row-${d.id}`}>
                        <td className="px-2 py-1" dir="ltr">{fmtDateTime(d.received_at, ar ? 'ar' : 'en')}</td>
                        <td className="px-2 py-1" dir="ltr">{d.from}</td>
                        <td className="px-2 py-1">
                          {d.status === 'pending'
                            ? <button type="button" className="hover:underline" data-testid={`emailin-open-${d.id}`} onClick={() => { setSelected(d); setReviewAction('discarded'); setRecordId(''); }}>{d.subject || t('emailin.no_subject')}</button>
                            : <span>{d.subject || t('emailin.no_subject')}</span>}
                        </td>
                        <td className="px-2 py-1 text-mute" dir="ltr">SPF {d.spf ?? '-'} · DKIM {d.dkim ?? '-'}</td>
                        <td className="px-2 py-1">{t(`emailin.status_${d.status}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
        )}
        <p className="text-xs text-mute" data-testid="emailin-review-note">{t('emailin.review_note')}</p>
      </div>
      {selected && (
        <FormDialog open onClose={() => setSelected(null)} testid="emailin-review" title={t('emailin.review_title')} busy={review.isPending} error={review.isError ? errText(review.error, t) : null}
          submitLabel={t('emailin.review_submit')} onSubmit={(note) => doReview(note)}>
          <div className="space-y-2 text-sm">
            <p data-testid="emailin-review-from"><span className="font-semibold">{t('emailin.col_from')}: </span><span dir="ltr">{selected.from}</span></p>
            <p data-testid="emailin-review-subject"><span className="font-semibold">{t('emailin.col_subject')}: </span>{selected.subject || t('emailin.no_subject')}</p>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border border-line p-2 text-xs" data-testid="emailin-review-body">{selected.body}</pre>
            <div className="flex gap-2">
              <label className="flex items-center gap-1"><input type="radio" name="emailin-action" data-testid="emailin-action-discarded" checked={reviewAction === 'discarded'} onChange={() => setReviewAction('discarded')} />{t('emailin.status_discarded')}</label>
              <label className="flex items-center gap-1"><input type="radio" name="emailin-action" data-testid="emailin-action-converted" checked={reviewAction === 'converted'} onChange={() => setReviewAction('converted')} />{t('emailin.status_converted')}</label>
            </div>
            {reviewAction === 'converted' && (
              <label className="block text-sm">
                <span className="font-semibold">{t('emailin.record_id')}</span>
                <input className="input mt-1 w-full" data-testid="emailin-record-id" dir="ltr" value={recordId} onChange={(e) => setRecordId(e.target.value)} placeholder={t('emailin.record_id_hint')} />
              </label>
            )}
          </div>
        </FormDialog>
      )}
    </section>
  );
}
