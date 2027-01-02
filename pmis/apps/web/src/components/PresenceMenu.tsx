import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useUpdateMyProfile } from '@/api/profile';
import { useMyPresence, usePresenceFeatures, useSetMyPresence } from '@/api/msg';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';
import { PresenceDot } from './PresenceDot';
import type { PresenceRef } from '@/api/types';
import '../styles/connect.css';
import { Select } from '@/components/ui/Select';

/** The clear-after choices of the menu (8072, design docs/spec/connect-presence.md): 30m, 1h, 4h, until midnight, custom. */
function untilOf(choice: string, custom: string): string | null {
  const now = Date.now();
  if (choice === '30m') return new Date(now + 30 * 60_000).toISOString();
  if (choice === '1h') return new Date(now + 60 * 60_000).toISOString();
  if (choice === '4h') return new Date(now + 4 * 60 * 60_000).toISOString();
  if (choice === 'today') { const d = new Date(); d.setHours(23, 59, 59, 0); return d.toISOString(); }
  if (choice === 'custom' && custom) { const d = new Date(custom); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  return null;
}

/**
 * 8072: my presence, in the top-bar user menu (the design's presence menu): the four states with their dot, the held
 * status note with a clear-after choice, and who sees my presence. Hidden while the organization keeps the door off.
 * Away is automatic (it derives from the heartbeat); picking it sets the state until the next activity.
 */
export function PresenceMenu() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const f = usePresenceFeatures();
  const on = f.data?.enabled === true;
  const myId = me.data?.user.id;
  const mine = useMyPresence(myId, on);
  const setPresence = useSetMyPresence();
  const update = useUpdateMyProfile();
  const [note, setNote] = useState<string | null>(null);
  const [clearAfter, setClearAfter] = useState('');
  const [custom, setCustom] = useState('');
  if (!on || !myId) return null;
  const cur: PresenceRef | undefined = mine.data?.[myId];
  const curVis: string = (me.data?.user.ui_prefs as { connect?: { presence_visibility?: string } } | undefined)?.connect?.presence_visibility ?? 'default';
  const noteShown = note ?? cur?.message ?? '';

  const pick = (status: string) => {
    const held = status === 'busy' || status === 'dnd';
    const until = held ? untilOf(clearAfter, custom) : null;
    if (clearAfter === 'custom' && held && !until) { toast(t('pres.until_invalid'), 'err'); return; }
    setPresence.mutate({ status, message: held && noteShown.trim() ? noteShown.trim().slice(0, 140) : null, until }, {
      onSuccess: () => { setNote(null); setClearAfter(''); setCustom(''); },
      onError: (e) => toast(errText(e, t), 'err'),
    });
  };
  const setVisibility = (v: 'default' | 'organization' | 'everyone' | 'nobody') => {
    const version = me.data?.user.version;
    if (version === undefined) return;
    update.mutate({ version: Number(version), patch: { ui_prefs: { connect: v === 'default' ? {} : { presence_visibility: v } } } }, {
      onError: (e) => toast(errText(e, t), 'err'),
    });
  };

  const STATES = ['available', 'away', 'busy', 'dnd'] as const;
  return (
    <div className="mb-1 rounded border border-line p-2" data-testid="presence-menu" data-connect-surface>
      <p className="mb-1 text-xs font-semibold text-mute">{t('pres.title')}</p>
      <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label={t('pres.title')}>
        {STATES.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={cur?.status === s} data-testid={`pres-pick-${s}`}
            className={`btn justify-start gap-1.5 px-2 py-1 text-xs ${cur?.status === s ? 'border-accent' : ''}`}
            onClick={() => pick(s)}>
            <PresenceDot show presence={{ status: s, message: null }} />{t(`pres.status_${s}`)}
            {s === 'away' && <span className="text-xs text-mute">{t('pres.automatic')}</span>}
          </button>
        ))}
      </div>
      <input className="input mt-2 w-full text-xs" data-testid="pres-note" maxLength={140} value={noteShown}
        placeholder={t('pres.note_placeholder')} onChange={(e) => setNote(e.target.value)} />
      <div className="mt-1 flex items-center gap-1">
        <Select className="input flex-1 text-xs" data-testid="pres-clear-after" value={clearAfter} onChange={(e) => setClearAfter(e.target.value)} aria-label={t('pres.clear_after')}>
          <option value="">{t('pres.clear_never')}</option>
          <option value="30m">{t('pres.clear_30m')}</option>
          <option value="1h">{t('pres.clear_1h')}</option>
          <option value="4h">{t('pres.clear_4h')}</option>
          <option value="today">{t('pres.clear_today')}</option>
          <option value="custom">{t('pres.clear_custom')}</option>
        </Select>
        {clearAfter === 'custom' && <input type="datetime-local" className="input flex-1 text-xs" data-testid="pres-clear-custom" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label={t('pres.clear_custom')} />}
      </div>
      <label className="mt-2 flex items-center gap-1 text-xs text-mute">{t('pres.visibility')}
        <Select className="input flex-1 text-xs" data-testid="pres-visibility" value={curVis} onChange={(e) => setVisibility(e.target.value as 'default' | 'organization' | 'everyone' | 'nobody')}>
          <option value="default">{t('pres.vis_default')}</option>
          <option value="everyone">{t('pres.vis_everyone')}</option>
          <option value="organization">{t('pres.vis_organization')}</option>
          <option value="nobody">{t('pres.vis_nobody')}</option>
        </Select>
      </label>
    </div>
  );
}
