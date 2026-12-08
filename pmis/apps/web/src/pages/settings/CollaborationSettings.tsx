import { Users } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCollaborationSettings, useSetCollaborationSetting, type CollaborationSetting } from '@/api/collaboration';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

type Key = CollaborationSetting['key'];

/**
 * Settings > Screens > Collaboration (migration 8060). Six switches: mind maps and whiteboards, template gallery, chat channels, video comments (on by default),
 * calls and autonomous agents (off by default). A System Admin changes one with a reason (audited). Switching a feature off hides it; its data is kept.
 */
export function CollaborationSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCollaborationSettings(), set = useSetCollaborationSetting();
  const [ask, setAsk] = useState<{ key: Key; enabled: boolean } | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="collab-set-loading" />;
  return (
    <section className="card space-y-4 p-4" data-testid="page-collab-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Users size={16} aria-hidden />{t('collab.set_title')}</h2>
        <p className="text-sm text-mute">{t('collab.set_note')}</p>
      </div>
      <ul className="space-y-3">
        {q.data.items.map((i) => (
          <li key={i.key}>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid={`collab-sw-${i.key}`} checked={i.enabled} onChange={(e) => setAsk({ key: i.key, enabled: e.target.checked })} />
              <span><span className="font-semibold">{t(`collab.sw_${i.key}`)}</span><span className="block text-xs text-mute">{t(`collab.sw_${i.key}_note`)}</span></span>
            </label>
          </li>
        ))}
      </ul>
      {ask && (
        <FormDialog open onClose={() => setAsk(null)} testid="collab-sw-dialog" title={t(`collab.sw_${ask.key}`)} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ ...ask, reason }, { onSuccess: () => { toast(t('settings.audited')); setAsk(null); } })}>
          <p className="text-sm text-mute">{ask.enabled ? t('collab.sw_confirm_on') : t('collab.sw_confirm_off')}</p>
        </FormDialog>
      )}
    </section>
  );
}
