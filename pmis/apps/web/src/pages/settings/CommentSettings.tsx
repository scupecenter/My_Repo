import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommentSettings, useSetCommentSettings } from '@/api/x';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Screens, Records, comments (contract 0.15.1162, R2-11): the emoji a reader may react to a comment with (1 to 8) and how many days a mention
 * waits for a reply before it drops off the "needs your reply" list. Own save, reason and audit row.
 */
export function CommentSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCommentSettings();
  const set = useSetCommentSettings();
  const [emojis, setEmojis] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <fieldset className="rounded-md border border-line p-3"><QueryFallback queries={[q]} testid="comment-settings-loading" /></fieldset>;
  const s = q.data;
  const list = (emojis ?? s.emojis.join(' ')).split(/\s+/).filter(Boolean);
  const d = days ?? s.needs_reply_days;
  const changed = list.join(' ') !== s.emojis.join(' ') || d !== s.needs_reply_days;
  const valid = list.length >= 1 && list.length <= 8 && new Set(list).size === list.length && list.every((e) => [...e].length <= 8) && d >= 1 && d <= 365;
  const body = (reason: string) => ({ version: s.version, body: { emojis: list, needs_reply_days: d, reason } });
  return (
    <fieldset className="mt-4 space-y-2 rounded-md border border-line p-3" data-testid="comment-settings">
      <legend className="px-1 text-sm font-semibold">{t('commentSettings.title')}</legend>
      <p className="text-xs text-mute">{t('commentSettings.note')}</p>
      <label className="block text-sm">{t('commentSettings.emojis')}
        <input className="input mt-1 w-72" data-testid="comment-settings-emojis" value={emojis ?? s.emojis.join(' ')} onChange={(e) => setEmojis(e.target.value)} />
      </label>
      <label className="block text-sm">{t('commentSettings.days')}
        <input className="input mt-1 w-32" type="number" min={1} max={365} data-testid="comment-settings-days" value={d} onChange={(e) => setDays(Number(e.target.value))} />
      </label>
      <button className="btn btn-accent" data-testid="comment-settings-save" disabled={!changed || !valid} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="comment-settings-dialog" title={t('commentSettings.title')} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setEmojis(null); setDays(null); } })} />
      )}
    </fieldset>
  );
}
