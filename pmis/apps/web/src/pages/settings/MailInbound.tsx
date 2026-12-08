import { Mail } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMailInbound, useMailInboundDrafts, useMailInboundMessages, useDeleteMailInbound, useReviewMailInboundDraft, useSaveMailInbound, type MailInboundAddress, type MailInboundDraft } from '@/api/mailInbound';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type Dlg =
  | { t: 'edit'; addr: MailInboundAddress | null }
  | { t: 'rotate'; addr: MailInboundAddress }
  | { t: 'delete'; addr: MailInboundAddress }
  | { t: 'toggle'; addr: MailInboundAddress };

const LOCAL_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/;
const MAIL_RE = /^([^\s@]+@[^\s@]+\.[^\s@]+|@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+)$/;
const DRAFT_FILTERS = ['pending', 'converted', 'discarded'] as const;

/**
 * Settings > Security > Email-in (N-064, contract 0.15.3054). Each address belongs to one register: a mail posted to it by the
 * gateway with that address's token becomes a record of the register (title from the subject, body from the text) and its files
 * go to the record. Only the listed sender addresses are accepted (all, when the list is empty) and only while enabled. The token
 * is shown once, on create or rotate; the server keeps its SHA-256 only. Every change has a reason and an audit row.
 */
export function MailInboundPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMailInbound();
  const defs = useRegisterDefs();
  const save = useSaveMailInbound();
  const del = useDeleteMailInbound();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [shown, setShown] = useState<{ local: string; token: string } | null>(null);
  const [mailsOf, setMailsOf] = useState<string | null>(null);
  const mails = useMailInboundMessages(mailsOf);
  const [reg, setReg] = useState('');
  const [local, setLocal] = useState('');
  const [titleCol, setTitleCol] = useState('');
  const [bodyCol, setBodyCol] = useState('');
  const [senders, setSenders] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [requireAuth, setRequireAuth] = useState(false);
  const [reviewOn, setReviewOn] = useState(false);
  const [dStatus, setDStatus] = useState<string | null>('pending');
  const drafts = useMailInboundDrafts(dStatus);
  const review = useReviewMailInboundDraft();
  const [sel, setSel] = useState<MailInboundDraft | null>(null);
  const [action, setAction] = useState<'converted' | 'discarded'>('discarded');
  const [recordId, setRecordId] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="emailin-loading" />;
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const close = () => setDlg(null);
  const done = () => { toast(t('settings.audited')); close(); };
  const registers = defs.data ?? [];
  const textCols = (key: string) => (registers.find((r) => r.register_key === key)?.fields ?? []).filter((f) => f.type === 'text');
  const senderList = senders.split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const open = (a: MailInboundAddress | null) => {
    setReg(a?.register_key ?? '');
    setLocal(a?.local_part ?? '');
    setTitleCol(a?.title_column ?? '');
    setBodyCol(a?.body_column ?? '');
    setSenders((a?.allowed_senders ?? []).join('\n'));
    setEnabled(a?.enabled ?? true);
    setRequireAuth(a?.require_auth ?? false);
    setReviewOn(a?.review_drafts ?? false);
    setDlg({ t: 'edit', addr: a });
  };
  const bodyOf = (a: MailInboundAddress) => ({ register_key: a.register_key, local_part: a.local_part, title_column: a.title_column, body_column: a.body_column, site_id: a.site_id, allowed_senders: a.allowed_senders, require_auth: a.require_auth, review_drafts: a.review_drafts });
  const onSaved = (local_part: string) => (r: { token?: string }) => { if (r.token) setShown({ local: local_part, token: r.token }); else toast(t('settings.audited')); close(); };
  const invalid = !reg || !LOCAL_RE.test(local) || !titleCol || !bodyCol || titleCol === bodyCol || senderList.some((s) => !MAIL_RE.test(s));
  return (
    <section className="card space-y-4 p-4" data-testid="page-email-in">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Mail size={16} aria-hidden />{t('emailin.title')}</h2>
        <p className="text-sm text-mute">{t('emailin.note')}</p>
      </div>
      <button className="btn btn-accent" data-testid="emailin-add" onClick={() => open(null)}>{t('emailin.add')}</button>
      {q.data.length === 0
        ? <p className="text-sm text-mute" data-testid="emailin-empty">{t('emailin.empty')}</p>
        : (
          <ul className="space-y-2">
            {q.data.map((a) => (
              <li key={a.id} className="rounded border border-line p-2 text-sm" data-testid={`emailin-addr-${a.id}`}>
                <div className="font-semibold"><span className="mono" dir="ltr">{a.local_part}</span> <span className="text-xs text-mute">({a.register_key})</span></div>
                <div className="text-xs text-mute">{t('emailin.columns', { title: a.title_column, body: a.body_column })}</div>
                <div className="text-xs" dir="ltr">{a.allowed_senders.length === 0 ? t('emailin.any_sender') : a.allowed_senders.join(', ')}</div>
                <div className="text-xs">{a.enabled ? t('emailin.on') : t('emailin.off')}{a.require_auth ? ` · ${t('emailin.flag_auth')}` : ''}{a.review_drafts ? ` · ${t('emailin.flag_review')}` : ''}</div>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button className="btn" data-testid={`emailin-edit-${a.id}`} onClick={() => open(a)}>{t('emailin.edit')}</button>
                  <button className="btn" data-testid={`emailin-toggle-${a.id}`} onClick={() => setDlg({ t: 'toggle', addr: a })}>{a.enabled ? t('emailin.turn_off') : t('emailin.turn_on')}</button>
                  <button className="btn" data-testid={`emailin-rotate-${a.id}`} onClick={() => setDlg({ t: 'rotate', addr: a })}>{t('emailin.rotate')}</button>
                  <button className="btn" data-testid={`emailin-mails-${a.id}`} onClick={() => setMailsOf(mailsOf === a.id ? null : a.id)}>{t('emailin.recent')}</button>
                  <button className="btn btn-danger" data-testid={`emailin-delete-${a.id}`} onClick={() => setDlg({ t: 'delete', addr: a })}>{t('emailin.delete')}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      {mailsOf && (
        <div className="space-y-2 border-t border-line pt-4" data-testid="emailin-mails">
          <h3 className="font-semibold">{t('emailin.recent')}</h3>
          {!mails.data && <QueryFallback queries={[mails]} testid="emailin-mails-loading" />}
          {mails.data && (mails.data.length === 0
            ? <p className="text-sm text-mute" data-testid="emailin-mails-empty">{t('emailin.no_mails')}</p>
            : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="emailin-table">
                  <thead><tr className="border-b border-line text-xs text-mute">
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_when')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_from')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_subject')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_auth')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_status')}</th>
                  </tr></thead>
                  <tbody>
                    {mails.data.map((m) => (
                      <tr key={m.id} className="border-b border-line" data-testid={`emailin-row-${m.id}`}>
                        <td className="px-2 py-1" dir="ltr">{fmtDateTime(m.created_at, lang)}</td>
                        <td className="px-2 py-1" dir="ltr">{m.from_address}</td>
                        <td className="px-2 py-1">{m.subject || t('emailin.no_subject')}</td>
                        <td className="px-2 py-1 text-mute" dir="ltr">SPF {m.spf ?? '-'} · DKIM {m.dkim ?? '-'}</td>
                        <td className="px-2 py-1">{t(`emailin.status_${m.status}`)}{m.error ? ` (${m.error})` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </div>
      )}
      <div className="space-y-2 border-t border-line pt-4" data-testid="emailin-drafts">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t('emailin.drafts')}</h3>
          {DRAFT_FILTERS.map((k) => (
            <button key={k} className={`btn ${dStatus === k ? 'btn-accent' : ''}`} data-testid={`emailin-filter-${k}`} onClick={() => setDStatus(k)}>{t(`emailin.draft_${k}`)}</button>
          ))}
          <button className={`btn ${dStatus === null ? 'btn-accent' : ''}`} data-testid="emailin-filter-all" onClick={() => setDStatus(null)}>{t('emailin.all')}</button>
        </div>
        {!drafts.data && <QueryFallback queries={[drafts]} testid="emailin-drafts-loading" />}
        {drafts.data && (drafts.data.length === 0
          ? <p className="text-sm text-mute" data-testid="emailin-drafts-empty">{t('emailin.drafts_empty')}</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="emailin-drafts-table">
                <thead><tr className="border-b border-line text-xs text-mute">
                  <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_when')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_address')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_from')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_subject')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_auth')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('emailin.col_status')}</th>
                </tr></thead>
                <tbody>
                  {drafts.data.map((d) => (
                    <tr key={d.id} className="border-b border-line" data-testid={`emailin-draft-${d.id}`}>
                      <td className="px-2 py-1" dir="ltr">{fmtDateTime(d.created_at, lang)}</td>
                      <td className="px-2 py-1" dir="ltr">{d.local_part}</td>
                      <td className="px-2 py-1" dir="ltr">{d.from_address}</td>
                      <td className="px-2 py-1">
                        {d.status === 'pending'
                          ? <button className="hover:underline" data-testid={`emailin-open-${d.id}`} onClick={() => { setSel(d); setAction('discarded'); setRecordId(''); }}>{d.subject || t('emailin.no_subject')}</button>
                          : <span>{d.subject || t('emailin.no_subject')}</span>}
                      </td>
                      <td className="px-2 py-1 text-mute" dir="ltr">SPF {d.spf ?? '-'} · DKIM {d.dkim ?? '-'}</td>
                      <td className="px-2 py-1">{t(`emailin.draft_${d.status}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        <p className="text-xs text-mute" data-testid="emailin-review-note">{t('emailin.review_note')}</p>
      </div>
      {sel && (
        <FormDialog open onClose={() => setSel(null)} testid="emailin-review" title={t('emailin.review_title')} busy={review.isPending} error={review.isError ? errText(review.error, t) : null}
          submitLabel={t('emailin.review_submit')}
          onSubmit={(note) => review.mutate({ id: sel.id, action, note, record_id: action === 'converted' && recordId.trim() !== '' ? recordId.trim() : null }, { onSuccess: () => { toast(t('settings.audited')); setSel(null); setRecordId(''); } })}>
          <div className="space-y-2 text-sm">
            <p data-testid="emailin-review-from"><span className="font-semibold">{t('emailin.col_from')}: </span><span dir="ltr">{sel.from_address}</span></p>
            <p data-testid="emailin-review-subject"><span className="font-semibold">{t('emailin.col_subject')}: </span>{sel.subject || t('emailin.no_subject')}</p>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border border-line p-2 text-xs" data-testid="emailin-review-body">{sel.body}</pre>
            <div className="flex gap-3">
              <label className="flex items-center gap-1"><input type="radio" name="emailin-action" data-testid="emailin-action-discarded" checked={action === 'discarded'} onChange={() => setAction('discarded')} />{t('emailin.action_discard')}</label>
              <label className="flex items-center gap-1"><input type="radio" name="emailin-action" data-testid="emailin-action-converted" checked={action === 'converted'} onChange={() => setAction('converted')} />{t('emailin.action_convert')}</label>
            </div>
            {action === 'converted' && (
              <label className="block">{t('emailin.record_id')}
                <input className="input mt-1 w-full" data-testid="emailin-record-id" dir="ltr" value={recordId} onChange={(e) => setRecordId(e.target.value)} />
                <span className="block text-xs text-mute">{t('emailin.record_id_hint')}</span>
              </label>
            )}
          </div>
        </FormDialog>
      )}
      {shown && (
        <FormDialog open onClose={() => setShown(null)} testid="emailin-token-dialog" title={t('emailin.token_title')} withReason={false} submitLabel={t('emailin.token_done')} onSubmit={() => setShown(null)}>
          <div className="space-y-2 text-sm">
            <p>{t('emailin.token_note', { address: shown.local })}</p>
            <p className="mono break-all rounded border border-line p-2" dir="ltr" data-testid="emailin-token">{shown.token}</p>
          </div>
        </FormDialog>
      )}
      {dlg?.t === 'edit' && (
        <FormDialog open onClose={close} testid="emailin-dialog" title={dlg.addr ? t('emailin.edit') : t('emailin.add')} busy={save.isPending} disabled={invalid}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ id: dlg.addr?.id, body: { register_key: reg, local_part: local, title_column: titleCol, body_column: bodyCol, allowed_senders: senderList, enabled, require_auth: requireAuth, review_drafts: reviewOn, reason } }, { onSuccess: onSaved(local) })}>
          <div className="space-y-2">
            <label className="block text-sm">{t('emailin.register')}
              <select className="input mt-1 w-full" data-testid="emailin-register" value={reg} onChange={(e) => { setReg(e.target.value); setTitleCol(''); setBodyCol(''); }}>
                <option value="">{t('emailin.pick')}</option>
                {registers.map((r) => <option key={r.register_key} value={r.register_key}>{lang === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
              </select>
            </label>
            <label className="block text-sm">{t('emailin.local')}
              <input className="input mt-1 w-full" data-testid="emailin-local" dir="ltr" value={local} maxLength={63} onChange={(e) => setLocal(e.target.value.toLowerCase())} />
              <span className="block text-xs text-mute">{t('emailin.local_note')}</span>
            </label>
            <label className="block text-sm">{t('emailin.title_col')}
              <select className="input mt-1 w-full" data-testid="emailin-title-col" value={titleCol} onChange={(e) => setTitleCol(e.target.value)}>
                <option value="">{t('emailin.pick')}</option>
                {textCols(reg).map((f) => <option key={f.code} value={f.code}>{lang === 'ar' && f.label_ar ? f.label_ar : f.label_en}</option>)}
              </select>
            </label>
            <label className="block text-sm">{t('emailin.body_col')}
              <select className="input mt-1 w-full" data-testid="emailin-body-col" value={bodyCol} onChange={(e) => setBodyCol(e.target.value)}>
                <option value="">{t('emailin.pick')}</option>
                {textCols(reg).map((f) => <option key={f.code} value={f.code}>{lang === 'ar' && f.label_ar ? f.label_ar : f.label_en}</option>)}
              </select>
            </label>
            <label className="block text-sm">{t('emailin.allowlist')}
              <textarea className="input mt-1 w-full" rows={3} data-testid="emailin-allowlist" dir="ltr" value={senders} onChange={(e) => setSenders(e.target.value)} />
              <span className="block text-xs text-mute">{t('emailin.allowlist_note')}</span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="emailin-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{t('emailin.enabled')}
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid="emailin-authresults" checked={requireAuth} onChange={(e) => setRequireAuth(e.target.checked)} />
              <span><span className="font-semibold">{t('emailin.authresults')}</span><span className="block text-xs text-mute">{t('emailin.authresults_note')}</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid="emailin-review-on" checked={reviewOn} onChange={(e) => setReviewOn(e.target.checked)} />
              <span><span className="font-semibold">{t('emailin.review_on')}</span><span className="block text-xs text-mute">{t('emailin.review_on_note')}</span></span>
            </label>
          </div>
        </FormDialog>
      )}
      {dlg?.t === 'toggle' && (
        <FormDialog open onClose={close} testid="emailin-toggle-dialog" title={dlg.addr.enabled ? t('emailin.turn_off') : t('emailin.turn_on')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ id: dlg.addr.id, body: { ...bodyOf(dlg.addr), enabled: !dlg.addr.enabled, reason } }, { onSuccess: done })}>
          <p className="text-sm">{t(dlg.addr.enabled ? 'emailin.confirm_off' : 'emailin.confirm_on', { address: dlg.addr.local_part })}</p>
        </FormDialog>
      )}
      {dlg?.t === 'rotate' && (
        <FormDialog open onClose={close} testid="emailin-rotate-dialog" title={t('emailin.rotate')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ id: dlg.addr.id, body: { ...bodyOf(dlg.addr), rotate: true, reason } }, { onSuccess: onSaved(dlg.addr.local_part) })}>
          <p className="text-sm">{t('emailin.confirm_rotate', { address: dlg.addr.local_part })}</p>
        </FormDialog>
      )}
      {dlg?.t === 'delete' && (
        <FormDialog open onClose={close} testid="emailin-delete-dialog" title={t('emailin.delete')} danger busy={del.isPending} error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ id: dlg.addr.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t('emailin.confirm_delete', { address: dlg.addr.local_part })}</p>
        </FormDialog>
      )}
    </section>
  );
}
