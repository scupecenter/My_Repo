import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCollabSettings, useSaveCollabSetting, type CollabKey } from '@/api/collab';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useErr } from './wf/useErr';

const KEYS: CollabKey[] = ['canvas', 'template_gallery', 'chat_channels', 'video_comments', 'calls', 'autonomous_agents'];
/** These two reach outside the app or act on their own: they ship OFF and only a System Admin turns them on, with a reason. */
const GATED = new Set<CollabKey>(['calls', 'autonomous_agents']);

/** Settings > Collaboration > Features (FT-35, FT-41; migration 8060). One switch per collaboration feature, each change with a reason. */
export function CollabFeatures() {
  const { t } = useTranslation();
  const toast = useToast();
  const err = useErr();
  const q = useCollabSettings();
  const save = useSaveCollabSetting();
  const [why, setWhy] = useState('');
  if (!q.data) return <section className="card p-4" data-testid="collab-features"><QueryFallback queries={[q]} testid="collab-features-loading" /></section>;
  const on = (k: CollabKey) => q.data.find((s) => s.key === k)?.enabled ?? false;
  const flip = (k: CollabKey) => save.mutate({ key: k, enabled: !on(k), reason: why.trim() }, { onSuccess: () => toast(t('collab.saved')), onError: (e) => toast(err(e)) });
  return (
    <section className="card space-y-3 p-4" data-testid="collab-features">
      <h2 className="font-bold">{t('collab.features_title')}</h2>
      <p className="text-sm text-mute">{t('collab.features_note')}</p>
      <label className="block text-sm">{t('collab.reason')}
        <input className="input mt-1 block w-72" data-testid="collab-reason" value={why} onChange={(e) => setWhy(e.target.value)} />
      </label>
      <ul className="divide-y divide-line">
        {KEYS.map((k) => (
          <li key={k} className="flex flex-wrap items-center gap-3 py-2" data-testid={`collab-feature-${k}`}>
            <span className="me-auto">
              <span className="font-semibold">{t(`collab.f_${k}`)}</span>
              <span className="block text-xs text-mute">{t(`collab.f_${k}_note`)}{GATED.has(k) ? ` ${t('collab.off_by_default')}` : ''}</span>
            </span>
            <span className="rounded px-1.5 py-0.5 text-xs" data-testid={`collab-state-${k}`}>{on(k) ? t('collab.on') : t('collab.off')}</span>
            <button className="btn" data-testid={`collab-flip-${k}`} disabled={why.trim().length < 3 || save.isPending} onClick={() => flip(k)}>{on(k) ? t('collab.switch_off') : t('collab.switch_on')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
