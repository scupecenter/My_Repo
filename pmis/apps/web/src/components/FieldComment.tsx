import { MessageSquarePlus, Send, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tip } from '@/components/Tip';

export const COMMENT_MAX = 4000;

/**
 * Field mode, comment on a task (WH-5, contract 0.15.1595). The text is queued like a snag photo and posted when there is a connection, with the same door and
 * rights as a comment made online. Nothing here is a permission. Shown only while the setting "comments_outbox" is on.
 */
export function FieldComment({ onQueue }: { onQueue: (body: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const ready = text.trim().length > 0;
  const send = async () => { if (await onQueue(text.trim())) { setText(''); setOpen(false); } };
  if (!open) {
    return <Tip text={t('fieldComment.open')}><button type="button" className="btn" aria-label={t('fieldComment.open')} data-testid="field-comment-open" onClick={() => setOpen(true)}><MessageSquarePlus size={14} aria-hidden /></button></Tip>;
  }
  return (
    <div className="w-full space-y-2" data-testid="field-comment-box">
      <textarea className="input w-full" rows={3} maxLength={COMMENT_MAX} aria-label={t('fieldComment.label')} placeholder={t('fieldComment.placeholder')} data-testid="field-comment-text" value={text} onChange={(e) => setText(e.target.value)} />
      <p className="text-xs text-mute">{t('fieldComment.note')}</p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" disabled={!ready} data-testid="field-comment-send" onClick={() => void send()}><Send size={14} aria-hidden />{t('fieldComment.send')}</button>
        <Tip text={t('fieldComment.close')}><button type="button" className="btn" aria-label={t('fieldComment.close')} onClick={() => setOpen(false)}><X size={14} aria-hidden /></button></Tip>
      </div>
    </div>
  );
}
