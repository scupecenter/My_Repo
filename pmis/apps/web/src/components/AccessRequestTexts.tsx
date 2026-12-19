import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccessRequestTexts, useOneClickGrant, useSaveAccessRequestTexts, useSaveOneClickGrant } from '@/api/admin';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { PlainInput } from '@/components/fieldTypeLibrary';

const KEYS = ['title', 'body', 'granted', 'declined'] as const;

/** N-045 option B: the texts of the access-request notices, edited here (System Admin only). A blank field keeps the built-in text. Audited with a reason. */
export function AccessRequestTexts() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAccessRequestTexts(true);
  const save = useSaveAccessRequestTexts();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ title: '', body: '', granted: '', declined: '' });
  if (!q.data) return null;
  const cur = q.data;
  const start = () => { setV({ title: cur.title, body: cur.body, granted: cur.granted, declined: cur.declined }); setOpen(true); };
  return (
    <>
    <section className="card space-y-2 p-4" data-testid="access-texts">
      <h2 className="font-bold">{t('accessReq.texts_title')}</h2>
      <p className="text-sm text-mute">{t('accessReq.texts_note')}</p>
      <button type="button" className="btn" data-testid="access-texts-edit" onClick={start}>{t('accessReq.texts_edit')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="access-texts-dialog" title={t('accessReq.texts_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: cur.version, body: { ...v, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })}>
          {KEYS.map((k) => (
            <label key={k} className="block text-sm font-semibold">{t(`accessReq.text_${k}`)}
              <PlainInput type="text" code="field" value={v[k]} onChange={(nv) => setV({ ...v, [k]: nv })} extra={{ className: "field mt-1 w-full", testid: `access-text-${k}`, maxLength: k === 'body' ? 300 : 200 }} />
            </label>
          ))}
        </FormDialog>
      )}
    </section>
    <OneClickGrantSection />
    </>
  );
}

/** K-4 (N-045, migration 10600): the one-click grant switch, off by default. Turning it on needs a reason and is audited. */
function OneClickGrantSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOneClickGrant(true);
  const save = useSaveOneClickGrant();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ enabled: false, notify_requester: true });
  if (!q.data) return null;
  const cur = q.data;
  const start = () => { setV({ enabled: cur.enabled, notify_requester: cur.notify_requester }); setOpen(true); };
  return (
    <section className="card space-y-2 p-4" data-testid="one-click-grant">
      <h2 className="font-bold">{t('accessReq.one_click_title')}</h2>
      <p className="text-sm text-mute">{t('accessReq.one_click_note')}</p>
      <p className="text-sm" data-testid="one-click-grant-state">{cur.enabled ? t('accessReq.one_click_on') : t('accessReq.one_click_off')}</p>
      <button type="button" className="btn" data-testid="one-click-grant-edit" onClick={start}>{t('accessReq.one_click_edit')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="one-click-grant-dialog" title={t('accessReq.one_click_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: cur.version, body: { ...v, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })}>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="one-click-grant-enabled" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />{t('accessReq.one_click_enabled')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="one-click-grant-notify" checked={v.notify_requester} onChange={(e) => setV({ ...v, notify_requester: e.target.checked })} />{t('accessReq.one_click_notify')}</label>
        </FormDialog>
      )}
    </section>
  );
}
