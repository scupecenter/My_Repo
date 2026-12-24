import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePmoDigest, usePmoDigestSettings, useSavePmoDigestSettings, useSendPmoDigest, useUnsubscribePmoDigest, type PmoDigestSettings } from '@/api/pmoDigest';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { diffConfig } from '@/lib/configDiff';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const SIGN = { added: '+', removed: '-', changed: '~' } as const;
const TONE = { added: 'text-okText', removed: 'text-dangerText', changed: 'text-warnText' } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mondayOf(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7;
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return m.toISOString().slice(0, 10);
}

/**
 * C2-6: the weekly summary of PMO settings changes for the portfolio board (Dashboard >
 * PMO settings digest). Generated on demand from the audit log — the `pmo.*` settings rows of
 * one week, grouped by setting, with before/after, the actor and a deep link. Empty weeks are
 * skipped, never sent. The manual send goes through the unified notifications module (in-app or
 * email, by the channel setting) to the board members; every member can opt out. The digest's
 * own settings live here (day/time/channel/recipients) and are off by default; no new scheduler
 * is switched on here.
 */
export function PmoSettingsDigest() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const toast = useToast();
  const [week, setWeek] = useState(() => mondayOf(new Date()));
  const digest = usePmoDigest(week);
  const settingsQ = usePmoDigestSettings();
  const send = useSendPmoDigest();
  const save = useSavePmoDigestSettings();
  const unsub = useUnsubscribePmoDigest();
  const [sendOpen, setSendOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const saved = settingsQ.data;
  const [form, setForm] = useState<PmoDigestSettings | null>(null);
  const v: PmoDigestSettings | null = form ?? saved ?? null;
  const badRecipients = useMemo(() => (v?.recipients ?? []).filter((id) => !UUID_RE.test(id)), [v]);
  const recipientsText = (v?.recipients ?? []).join('\n');
  const setRecipients = (text: string) => {
    if (!v) return;
    setForm({ ...v, recipients: text.split('\n').map((x) => x.trim()).filter(Boolean) });
  };
  return (
    <div className="space-y-4" data-testid="page-pmo-digest">
      {/* Decision 11: an unsaved digest-settings draft is asked about before the user leaves (Save asks for the reason, as the save dialog does) */}
      <UnsavedGuard scope="settings" dirty={form !== null} needsReason label={t('pmoDigest.settings_title')}
        onSave={(reason) => {
          if (!v || badRecipients.length > 0) return false;
          return new Promise<boolean>((res) => {
            save.mutate({ input: { enabled: v.enabled, day: v.day, time: v.time, channel: v.channel, recipients: v.recipients, unsubscribed: v.unsubscribed, reason }, version: saved?.version ?? 1 },
              { onSuccess: () => { toast(t('settings.audited')); setForm(null); res(true); }, onError: () => res(false) });
          });
        }} />
      <div>
        <h1 className="text-2xl font-bold">{t('pmoDigest.title')}</h1>
        <p className="text-sm text-mute">{t('pmoDigest.note')}</p>
      </div>
      <section className="card space-y-3 p-4" data-testid="pmo-digest">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-sm font-semibold">{t('pmoDigest.week')}
            <input type="date" className="input mt-1" data-testid="pmo-week" value={week} onChange={(e) => { if (e.target.value) setWeek(mondayOf(new Date(`${e.target.value}T00:00:00Z`))); }} />
          </label>
          <button type="button" className="btn btn-accent" data-testid="pmo-send" disabled={!digest.data || digest.data.empty || send.isPending} onClick={() => setSendOpen(true)}>{t('pmoDigest.send')}</button>
          <button type="button" className="btn" data-testid="pmo-unsubscribe" disabled={unsub.isPending} onClick={() => unsub.mutate(undefined, { onSuccess: () => toast(t('pmoDigest.unsubscribed')) })}>{t('pmoDigest.unsubscribe')}</button>
        </div>
        {sendNotice && <p role="status" className="text-sm text-mute" data-testid="pmo-send-notice">{sendNotice}</p>}
        {digest.isLoading || digest.isError || !digest.data ? <QueryFallback queries={[digest]} testid="pmo-digest-loading" /> : digest.data.empty ? (
          <p className="text-sm text-mute" data-testid="pmo-empty">{t('pmoDigest.empty')}</p>
        ) : (
          <>
            <p className="text-sm text-mute" data-testid="pmo-count">{t('pmoDigest.count', { changes: digest.data.change_count, groups: digest.data.groups.length })}</p>
            {digest.data.truncated && <p className="text-sm text-mute" data-testid="pmo-truncated">{t('pmoDigest.truncated')}</p>}
            <ul className="space-y-4" data-testid="pmo-groups">
              {digest.data.groups.map((g) => (
                <li key={g.setting} className="rounded-md border border-line p-3" data-testid={`pmo-group-${g.setting}`}>
                  <p className="flex flex-wrap items-center gap-2"><span className="chip bg-card2 font-mono text-xs" dir="ltr">{g.setting}</span><span className="text-xs text-mute">{t('pmoDigest.group_count', { count: g.count })}</span></p>
                  <ul className="mt-2 space-y-2">
                    {g.changes.map((c) => {
                      const lines = diffConfig(c.before, c.after);
                      return (
                        <li key={c.id} className="text-sm" data-testid={`pmo-change-${c.id}`}>
                          <p className="text-xs text-mute">{t('pmoDigest.by', { name: c.actor?.display_name ?? t('pmoDigest.system'), when: fmtDateTime(c.at, lang) })}{c.reason ? ` — ${t('pmoDigest.reason')}: ${c.reason}` : ''}</p>
                          {lines.length > 0 && (
                            <ul className="mt-1 space-y-1 font-mono text-xs" dir="ltr">
                              {lines.map((l) => (
                                <li key={l.path} className={TONE[l.kind]} data-kind={l.kind}>{SIGN[l.kind]} {l.path}: {l.kind === 'changed' ? `${l.from} -> ${l.to}` : l.kind === 'added' ? l.to : l.from}</li>
                              ))}
                            </ul>
                          )}
                          <p className="mt-1 text-xs"><a className="hover:underline" href={c.link}>{t('pmoDigest.open_setting')}</a></p>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {settingsQ.isError ? <p role="alert" className="card p-4 text-lateInk" data-testid="pmo-settings-error">{errText(settingsQ.error, t)}</p> : saved && v && (
        <section className="card space-y-3 p-4" data-testid="pmo-settings">
          <div>
            <h2 className="font-bold">{t('pmoDigest.settings_title')}</h2>
            <p className="text-sm text-mute">{t('pmoDigest.settings_note')}</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="pmo-enabled" checked={v.enabled} onChange={(e) => setForm({ ...v, enabled: e.target.checked })} />
            {t('pmoDigest.enabled')}
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="block text-sm font-semibold">{t('pmoDigest.day')}
              <select className="input mt-1 w-auto" data-testid="pmo-day" value={v.day} onChange={(e) => setForm({ ...v, day: Number(e.target.value) })}>
                {[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{t(`pmoDigest.day_${d}`)}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">{t('pmoDigest.time')}
              <input type="time" className="input mt-1" data-testid="pmo-time" value={v.time} onChange={(e) => setForm({ ...v, time: e.target.value })} />
            </label>
            <label className="block text-sm font-semibold">{t('pmoDigest.channel')}
              <select className="input mt-1 w-auto" data-testid="pmo-channel" value={v.channel} onChange={(e) => setForm({ ...v, channel: e.target.value as 'in_app' | 'email' })}>
                <option value="in_app">{t('pmoDigest.channel_in_app')}</option>
                <option value="email">{t('pmoDigest.channel_email')}</option>
              </select>
            </label>
          </div>
          <label className="block text-sm font-semibold">{t('pmoDigest.recipients')}
            <textarea dir="ltr" className="input mt-1 min-h-20 w-full max-w-lg font-mono text-xs" data-testid="pmo-recipients" value={recipientsText} onChange={(e) => setRecipients(e.target.value)} placeholder={t('pmoDigest.recipients_ph')} />
            <span className="block text-xs font-normal text-mute">{t('pmoDigest.recipients_note')}</span>
          </label>
          {badRecipients.length > 0 && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-recipients-bad">{t('pmoDigest.recipients_bad')}</p>}
          <p className="text-xs text-mute">{t('pmoDigest.unsubscribed_n', { count: v.unsubscribed.length })}</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-accent" data-testid="pmo-save" disabled={!form || badRecipients.length > 0 || save.isPending} onClick={() => setSaveOpen(true)}>{t('common.save')}</button>
            <button type="button" className="btn" data-testid="pmo-discard" disabled={!form} onClick={() => setForm(null)}>{t('common.cancel')}</button>
          </div>
        </section>
      )}
      {sendOpen && (
        <FormDialog open onClose={() => setSendOpen(false)} testid="pmo-send-dialog" title={t('pmoDigest.send')} busy={send.isPending}
          error={send.isError ? errText(send.error, t) : null}
          onSubmit={(reason) => send.mutate({ week, reason }, {
            onSuccess: (r) => {
              setSendNotice(r.sent ? t('pmoDigest.sent', { count: r.change_count, recipients: r.recipients?.length ?? 0 }) : t('pmoDigest.skipped_empty'));
              toast(r.sent ? t('pmoDigest.sent', { count: r.change_count, recipients: r.recipients?.length ?? 0 }) : t('pmoDigest.skipped_empty'));
              setSendOpen(false);
            },
          })} />
      )}
      {saveOpen && v && (
        <FormDialog open onClose={() => setSaveOpen(false)} testid="pmo-save-dialog" title={t('pmoDigest.settings_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ input: { enabled: v.enabled, day: v.day, time: v.time, channel: v.channel, recipients: v.recipients, unsubscribed: v.unsubscribed, reason }, version: saved?.version ?? 1 }, {
            onSuccess: () => { toast(t('settings.audited')); setSaveOpen(false); setForm(null); },
          })} />
      )}
    </div>
  );
}
