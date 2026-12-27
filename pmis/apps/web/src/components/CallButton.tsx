import { Phone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useCallsFeatures, useLiveCall, useStartCall, type CallKind } from '@/api/calls';
import { useConnectMobileFeatures } from '@/api/connectMobile';
import { callsSurfaceOn, mayJoinCall } from '../../../connectmobile/src/calls';
import type { ConnectMobileSettings } from '../../../connectmobile/src/settings';
import { errText } from './FormDialog';

/**
 * Calls (8064): the call button of a conversation header (direct thread, channel or meeting). Shows only while the
 * module and the per-surface switch are on; joins the live call when one is live, starts one otherwise. The server
 * re-checks membership, the switch and the configuration on every start.
 */
export function CallButton({ kind, refId, testid }: { kind: CallKind; refId: string; testid: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const features = useCallsFeatures();
  const mobile = useConnectMobileFeatures();
  const live = useLiveCall(kind, refId);
  const start = useStartCall();
  const serverOn = features.data?.enabled === true && features.data?.[kind === 'direct' ? 'direct' : kind === 'channel' ? 'channels' : 'meetings'] === true;
  // On the phone the Connect Mobile call switches gate the surface too (OFF by default).
  const mobileSettings = mobile.data?.settings as unknown as ConnectMobileSettings | undefined;
  const on = serverOn && (!Capacitor.isNativePlatform()
    || (mobileSettings !== undefined && callsSurfaceOn(mobileSettings) && mayJoinCall(mobileSettings, navigator.onLine).ok));
  if (!on) return null;
  const liveId = live.data?.id ?? null;
  const go = (id: string) => nav(`/connect/calls/${id}`);
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" className="btn px-2 py-1 text-xs" data-testid={testid} disabled={start.isPending}
        title={t(liveId ? 'calls.join' : 'calls.start')}
        onClick={() => { if (liveId) { go(liveId); } else start.mutate({ kind, ref_id: refId }, { onSuccess: (c) => go(c.id) }); }}>
        <Phone size={12} aria-hidden />{t(liveId ? 'calls.join' : 'calls.start')}
      </button>
      {liveId && <span className="chip bg-okSoft text-okInk" data-testid={`${testid}-live`}>{t('calls.live')}</span>}
      {start.isError && <span role="alert" className="text-xs text-lateInk" data-testid={`${testid}-error`}>{errText(start.error, t)}</span>}
    </span>
  );
}
