import { EvidenceDot } from '@/components/EvidenceDot';
import { checklistEvidence } from '@/lib/checklistEvidence';
import { Camera, FileSignature, Send, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFieldForms, useSiteFieldForms } from '@/api/fieldForms';
import type { FieldFormKind } from '@/api/types';
import { FieldFormQcReportSummary, FieldFormQcReview } from '@/components/FieldFormQcReview';
import { SignaturePad } from '@/components/SignaturePad';
import { shrinkPhoto } from '@/lib/photoShrink';
import { Select } from '@/components/ui/Select';

type FormLinks = { task_id?: string | null; work_order_ref?: string | null; acceptance_record_id?: string | null; rework_of_submission_id?: string | null };
export type FormDraft = { formCode: string; formLabel: string; answers: Record<string, unknown>; signature: string | null; signerName: string | null; photos?: Record<string, string>; links?: FormLinks };
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Required fields filled, a number is a number, a choice is one of the options; the kind's signature needs the drawing and the name. Same rules as the server (checkAnswers). */
export function formProblems(form: FieldFormKind, answers: Record<string, unknown>, signature: string | null, signer: string, photos: Record<string, string> = {}, links: FormLinks = {}): string[] {
  const out: string[] = [];
  for (const f of form.fields) {
    const v = answers[f.key];
    if (f.type === 'check') {
      // ISDP-05: a required KCP/Smart QC point is answered pass/fail and an
      // answered point always needs its photo; measurement limits fail it
      // and a failure takes its comment.
      if (f.qc) {
        if (typeof v !== 'boolean') { if (!f.qc.optional) out.push(f.key); }
        else {
          if (!photos[f.key]) out.push(`photo:${f.key}`);
          const m = f.qc.measurement;
          const mv = answers[`${f.key}__measurement`];
          if (m?.required && typeof mv !== 'number') out.push(`${f.key}__measurement`);
          const outOfLimits = !!m && typeof mv === 'number'
            && ((m.min != null && mv < m.min) || (m.max != null && mv > m.max));
          const failed = v === false || outOfLimits;
          const cv = answers[`${f.key}__comment`];
          if (failed && f.qc.comment_required_on_fail !== false && !(typeof cv === 'string' && cv.trim())) {
            out.push(`${f.key}__comment`);
          }
        }
      } else if (f.required && v !== true) out.push(f.key);
      else if (v === true && f.photo === 'required' && !photos[f.key]) out.push(`photo:${f.key}`);
      continue;
    }
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (empty && f.required) out.push(f.key);
    else if (!empty && f.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) out.push(f.key);
    else if (!empty && f.type === 'choice' && (typeof v !== 'string' || !f.options.includes(v))) out.push(f.key);
  }
  if (form.signature && (!signature || !signer.trim())) out.push('signature');
  // KCP/Smart QC links: required by the form quality settings, and a
  // given id must be an id (the server re-checks site and form).
  if (form.fields.some((f) => f.qc)) {
    const q = form.quality;
    if (q?.require_task && !links.task_id) out.push('links:task_id');
    if (q?.require_work_order && !(links.work_order_ref ?? '').trim()) out.push('links:work_order_ref');
    if (q?.require_acceptance && !links.acceptance_record_id) out.push('links:acceptance_record_id');
    for (const k of ['task_id', 'acceptance_record_id', 'rework_of_submission_id'] as const) {
      if (links[k] && !UUID.test(links[k]!)) out.push(`links:${k}`);
    }
  }
  return out;
}

/**
 * Field mode > Forms (contract 0.15.1496): the person picks a form kind, fills it, signs on the screen and queues it. It is saved on the device and sent when there is a
 * connection (the same queue as the photos and the fixes). Below, the forms already sent for the site (read online only).
 */
export function FieldFormsPanel({ siteId, online, onQueue }: { siteId: string | null; online: boolean; onQueue: (d: FormDraft) => Promise<boolean> }) {
  const { t, i18n } = useTranslation();
  const kinds = useFieldForms();
  const sent = useSiteFieldForms(online ? siteId : null);
  const enabled = useMemo(() => (kinds.data?.forms ?? []).filter((f) => f.enabled), [kinds.data]);
  const [code, setCode] = useState('');
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [sig, setSig] = useState<string | null>(null);
  const [signer, setSigner] = useState('');
  const [tried, setTried] = useState(false);
  const [padKey, setPadKey] = useState(0);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [links, setLinks] = useState<FormLinks>({});
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const [qcOpen, setQcOpen] = useState<string | null>(null);
  const ar = i18n.language === 'ar';
  const form = enabled.find((f) => f.code === code) ?? null;
  const bad = form ? formProblems(form, answers, sig, signer, photos, links) : [];
  const name = (f: { name_en: string; name_ar: string }) => (ar && f.name_ar) || f.name_en;
  const submit = async () => {
    if (!form) return;
    setTried(true);
    if (bad.length) return;
    const ok = await onQueue({ formCode: form.code, formLabel: name(form), answers, signature: form.signature ? sig : null, signerName: form.signature ? signer.trim() : null,
      photos: Object.fromEntries(Object.entries(photos).filter(([k]) => answers[k] === true || form.fields.some((f) => f.key === k && f.qc))),
      links: { task_id: links.task_id?.trim() || null, work_order_ref: links.work_order_ref?.trim() || null, acceptance_record_id: links.acceptance_record_id?.trim() || null, rework_of_submission_id: links.rework_of_submission_id?.trim() || null } });
    if (ok) { setPhotos({}); setAnswers({}); setLinks({}); setSig(null); setSigner(''); setTried(false); setPadKey((k) => k + 1); }
  };
  return (
    <section className="card space-y-3 p-4" data-testid="field-forms">
      <h2 className="flex items-center gap-2 font-bold"><FileSignature size={16} aria-hidden />{t('field.forms_title')}</h2>
      {!siteId && <p className="text-sm text-mute" data-testid="field-forms-nosite">{t('field.forms_pick_site')}</p>}
      {siteId && kinds.data && enabled.length === 0 && <p className="text-sm text-mute" data-testid="field-forms-none">{t('field.forms_none')}</p>}
      {siteId && enabled.length > 0 && (
        <>
          <Select className="input" aria-label={t('field.forms_pick')} data-testid="field-form-kind" value={code} onChange={(e) => { setCode(e.target.value); setPhotos({}); setPhotoErr(null); setAnswers({}); setLinks({}); setSig(null); setSigner(''); setTried(false); setPadKey((k) => k + 1); }}>
            <option value="">{t('field.forms_pick')}</option>
            {enabled.map((f) => <option key={f.code} value={f.code}>{name(f)}</option>)}
          </Select>
          {form && (
            <div className="space-y-3" data-testid="field-form-body">
              {form.fields.map((f) => {
                const err = tried && bad.includes(f.key);
                const label = `${(ar && f.label_ar) || f.label_en}${f.required ? ' *' : ''}`;
                const common = { id: `ff-${f.key}`, 'data-testid': `ff-${f.key}`, 'aria-invalid': err || undefined, 'aria-describedby': err ? `ff-error-${f.key}` : undefined } as const;
                return (
                  <div key={f.key}>
                    <label className="block text-xs font-semibold text-mute" htmlFor={`ff-${f.key}`}>{label}</label>
                    {f.type === 'check' && (
                      <div className="mt-1 flex flex-wrap items-center gap-3" data-testid={`ffc-${f.key}`}>
                        {f.qc ? (
                          <Select {...common} className="input" aria-label={`${t('field.qc_point')}: ${label}`} value={answers[f.key] === undefined ? '' : String(answers[f.key])} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value === '' ? undefined : e.target.value === 'true' })}>
                            <option value="">-</option><option value="true">{t('field.qc_pass')}</option><option value="false">{t('field.qc_fail')}</option>
                          </Select>
                        ) : (
                          <label className="flex items-center gap-2 text-sm"><input {...common} type="checkbox" checked={answers[f.key] === true} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.checked })} />{t('field.check_done')}</label>
                        )}
                        {((f.photo === 'optional' || f.photo === 'required') && (answers[f.key] === true || (f.qc && typeof answers[f.key] === 'boolean'))) && (
                          <>
                            <label className="btn cursor-pointer gap-1" title={t('field.check_photo_tip')}><Camera size={14} aria-hidden />{photos[f.key] ? t('field.check_retake') : t('field.check_photo')}{f.photo === 'required' ? ' *' : ''}
                              <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label={`${t('field.check_photo')}: ${label}`} data-testid={`ffp-${f.key}`} aria-invalid={(photoErr === f.key || (tried && bad.includes(`photo:${f.key}`))) || undefined} aria-describedby={photoErr === f.key ? `ff-photo-error-${f.key}` : tried && bad.includes(`photo:${f.key}`) ? `ffe-${f.key}` : undefined}
                                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (!file) return; void shrinkPhoto(file).then((u) => { if (u) { setPhotoErr(null); setPhotos((p) => ({ ...p, [f.key]: u })); } else setPhotoErr(f.key); }); }} /></label>
                            {photos[f.key] && (
                              <span className="flex items-center gap-2"><img src={photos[f.key]} width={48} height={48} alt={t('field.check_photo_alt', { item: (ar && f.label_ar) || f.label_en })} className="h-12 w-12 rounded object-cover" data-testid={`ffi-${f.key}`} />
                                <button type="button" className="btn" aria-label={t('field.check_remove')} title={t('field.check_remove')} data-testid={`ffx-${f.key}`} onClick={() => setPhotos((p) => { const n = { ...p }; delete n[f.key]; return n; })}><Trash2 size={14} aria-hidden /></button></span>
                            )}
                            {photoErr === f.key && <span role="alert" id={`ff-photo-error-${f.key}`} className="text-xs text-danger">{t('field.check_photo_failed')}</span>}
                          </>
                        )}
                      </div>
                    )}
                    {f.qc && typeof answers[f.key] === 'boolean' && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {f.qc.measurement && (
                          <input className="input" type="number" inputMode="decimal" data-testid={`ffm-${f.key}`}
                            aria-label={`${t('field.qc_measurement')} (${f.qc.measurement.unit})`}
                            placeholder={`${t('field.qc_measurement')} (${f.qc.measurement.unit})`}
                            value={answers[`${f.key}__measurement`] === undefined ? '' : String(answers[`${f.key}__measurement`])}
                            onChange={(e) => setAnswers({ ...answers, [`${f.key}__measurement`]: e.target.value === '' ? undefined : Number(e.target.value) })} />
                        )}
                        <input className="input min-w-48 flex-1" maxLength={1000} data-testid={`ffcmt-${f.key}`}
                          aria-label={t('field.qc_comment')} placeholder={t('field.qc_comment')}
                          value={String(answers[`${f.key}__comment`] ?? '')}
                          onChange={(e) => setAnswers({ ...answers, [`${f.key}__comment`]: e.target.value })} />
                      </div>
                    )}
                    {f.type === 'text' && <input {...common} className="input mt-1 w-full" maxLength={200} value={String(answers[f.key] ?? '')} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })} />}
                    {f.type === 'longtext' && <textarea {...common} rows={3} className="input mt-1 w-full" maxLength={4000} value={String(answers[f.key] ?? '')} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })} />}
                    {f.type === 'number' && <input {...common} type="number" inputMode="decimal" className="input mt-1 w-full" value={answers[f.key] === undefined ? '' : String(answers[f.key])} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value === '' ? undefined : Number(e.target.value) })} />}
                    {f.type === 'yesno' && (
                      <Select {...common} className="input mt-1 w-full" value={answers[f.key] === undefined ? '' : String(answers[f.key])} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value === '' ? undefined : e.target.value === 'true' })}>
                        <option value="">-</option><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option>
                      </Select>
                    )}
                    {f.type === 'choice' && (
                      <Select {...common} className="input mt-1 w-full" value={String(answers[f.key] ?? '')} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value === '' ? undefined : e.target.value })}>
                        <option value="">-</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                      </Select>
                    )}
                    {err && <p role="alert" id={`ff-error-${f.key}`} className="mt-1 text-xs text-danger">{t('field.forms_required')}</p>}
                    {tried && bad.includes(`photo:${f.key}`) && <p role="alert" id={`ffe-${f.key}`} className="mt-1 text-xs text-danger" data-testid={`ffe-${f.key}`}>{t('field.check_photo_required')}</p>}
                  </div>
                );
              })}
              {form.fields.some((f) => f.qc) && (
                <div className="grid gap-2 sm:grid-cols-2" data-testid="field-form-links">
                  {([['task_id', form.quality?.require_task], ['work_order_ref', form.quality?.require_work_order], ['acceptance_record_id', form.quality?.require_acceptance], ['rework_of_submission_id', false]] as const).map(([key, required]) => (
                    <div key={key}>
                      <label className="block text-xs font-semibold text-mute" htmlFor={`ff-link-${key}`}>{t(`field.qc_link_${key}`)}{required ? ' *' : ''}</label>
                      <input id={`ff-link-${key}`} data-testid={`ff-link-${key}`} className="input mt-1 w-full" dir="ltr" maxLength={key === 'work_order_ref' ? 80 : 36}
                        aria-invalid={(tried && bad.includes(`links:${key}`)) || undefined} aria-describedby={tried && bad.includes(`links:${key}`) ? `ffe-link-${key}` : undefined}
                        value={links[key] ?? ''} onChange={(e) => setLinks({ ...links, [key]: e.target.value })} />
                      {tried && bad.includes(`links:${key}`) && <p role="alert" id={`ffe-link-${key}`} className="mt-1 text-xs text-danger" data-testid={`ffe-link-${key}`}>{t('field.qc_link_required')}</p>}
                    </div>
                  ))}
                </div>
              )}
              {form.signature && (
                <div className="space-y-2" data-testid="field-form-signature">
                  <label className="block text-xs font-semibold text-mute" htmlFor="ff-signer">{t('field.forms_signer')} *</label>
                  <input id="ff-signer" data-testid="ff-signer" className="input w-full" maxLength={120} value={signer} aria-invalid={(tried && bad.includes('signature')) || undefined} aria-describedby={tried && bad.includes('signature') ? 'field-form-sig-err' : undefined} onChange={(e) => setSigner(e.target.value)} />
                  <p className="text-xs font-semibold text-mute">{t('field.forms_sign_here')} *</p>
                  <SignaturePad key={padKey} onChange={setSig} />
                  {tried && bad.includes('signature') && <p role="alert" id="field-form-sig-err" className="text-xs text-danger" data-testid="field-form-sig-err">{t('field.forms_sign_required')}</p>}
                </div>
              )}
              <button type="button" className="btn btn-accent gap-1" data-testid="field-form-queue" onClick={() => void submit()}><Send size={14} aria-hidden />{t('field.forms_queue')}</button>
            </div>
          )}
        </>
      )}
      {siteId && online && sent.data && sent.data.length > 0 && (
        <div className="space-y-2 border-t border-line pt-2" data-testid="field-forms-sent">
          <h3 className="text-sm font-semibold">{t('field.forms_sent')}</h3>
          {(kinds.data?.forms ?? []).some((x) => x.fields.some((f) => f.qc)) && <FieldFormQcReportSummary siteId={siteId} />}
          {sent.data.slice(0, 20).map((s) => {
            const k = (kinds.data?.forms ?? []).find((x) => x.code === s.form_code);
            const hasQc = !!k?.fields.some((f) => f.qc);
            return (
              <div key={s.id} className="space-y-2">
                <p className="flex flex-wrap items-center gap-2 text-sm text-mute" data-testid="field-form-sent">
                  <span>{k ? name(k) : s.form_code}{s.signed && s.signer_name ? `, ${s.signer_name}` : ''}{s.photo_keys && s.photo_keys.length > 0 ? `, ${t('field.check_photos_count', { count: s.photo_keys.length })}` : ''}</span>
                  {(() => { const ev = k ? checklistEvidence(k.fields, s.answers as Record<string, unknown>, s.photo_keys ?? []) : undefined; return ev ? <EvidenceDot docs={ev} hint={t('field.check_evidence', { have: ev.approved, need: ev.need })} testid="field-form-evidence" /> : null; })()}
                  <span className="text-xs">{new Date(s.submitted_at).toLocaleString(ar ? 'ar-LY' : 'en-GB')}</span>
                  {hasQc && (
                    <button type="button" className="btn btn-sm" data-testid={`field-form-qc-toggle-${s.id}`}
                      aria-expanded={qcOpen === s.id} onClick={() => setQcOpen(qcOpen === s.id ? null : s.id)}>
                      {t('field.qc_review')}
                    </button>
                  )}
                </p>
                {hasQc && qcOpen === s.id && <FieldFormQcReview submissionId={s.id} siteId={siteId} kind={k} />}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
