import { Circle, Mic, MicOff, MonitorUp, PhoneOff, Square, Video, VideoOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { Room, RoomEvent, Track } from 'livekit-client';
import { getCallToken, useCall, useCallEgress, useCallsFeatures, useEndCall } from '@/api/calls';
import { useMe } from '@/api/hooks';
import { QueryFallback } from '@/components/States';
import { errText } from '@/components/FormDialog';

/**
 * Calls (8064): the call page. The server mints the LiveKit room token (membership proof and audit happen on the
 * token endpoint); the page connects with livekit-client, publishes the microphone (and the camera when video is on)
 * and renders the remote tracks. Leaving disconnects; the starter (or the meeting organizer) may end the call for all.
 */
export function CallPage() {
  const { t } = useTranslation();
  const { callId } = useParams();
  const nav = useNavigate();
  const me = useMe(true);
  const call = useCall(callId);
  const features = useCallsFeatures();
  const end = useEndCall();
  const egress = useCallEgress();
  const [state, setState] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [err, setErr] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);
  const [shareOn, setShareOn] = useState(false);
  const [room] = useState(() => new Room());
  const tilesRef = useRef<HTMLDivElement>(null);
  const videoAllowed = features.data?.video !== false;
  const mine = call.data && me.data ? call.data.started_by.id === me.data.user.id : false;

  useEffect(() => {
    if (!callId) return;
    let cancelled = false;
    const onTrack = (track: Track) => {
      const host = tilesRef.current;
      if (!host) return;
      const el = track.attach();
      el.setAttribute('data-track', track.sid ?? '');
      if (track.kind === Track.Kind.Video) el.className = 'max-h-64 rounded-md bg-black';
      else el.className = 'hidden';
      host.appendChild(el);
    };
    const offTrack = (track: Track) => { track.detach().forEach((el) => el.remove()); };
    room.on(RoomEvent.TrackSubscribed, onTrack);
    room.on(RoomEvent.TrackUnsubscribed, offTrack);
    room.on(RoomEvent.Disconnected, () => { if (!cancelled) setState('error'); });
    void (async () => {
      try {
        const tok = await getCallToken(callId);
        if (cancelled) return;
        await room.connect(tok.url, tok.token, tok.ice_servers.length ? { rtcConfig: { iceServers: tok.ice_servers } } : undefined);
        await room.localParticipant.setMicrophoneEnabled(true);
        if (cancelled) { room.disconnect(); return; }
        setState('live');
      } catch (e) {
        if (!cancelled) { setErr(e instanceof Error ? e.message : String(e)); setState('error'); }
      }
    })();
    return () => {
      cancelled = true;
      room.off(RoomEvent.TrackSubscribed, onTrack);
      room.off(RoomEvent.TrackUnsubscribed, offTrack);
      room.removeAllListeners(RoomEvent.Disconnected);
      room.disconnect();
    };
  }, [callId, room]);

  const toggleMic = async () => { const next = !micOn; await room.localParticipant.setMicrophoneEnabled(next); setMicOn(next); };
  const toggleCam = async () => { const next = !camOn; await room.localParticipant.setCameraEnabled(next); setCamOn(next); };
  const toggleShare = async () => { const next = !shareOn; await room.localParticipant.setScreenShareEnabled(next); setShareOn(next); };
  const leave = () => { room.disconnect(); nav(-1); };

  if (!call.data) return <QueryFallback queries={[call]} testid="call-loading" />;
  const c = call.data;
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4" data-testid="page-call">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold" data-testid="call-title">{t('calls.title')}</h1>
        <span className={`chip ${c.live ? 'bg-okSoft text-okInk' : 'bg-soft text-mute'}`} data-testid="call-live">{t(c.live ? 'calls.live' : 'calls.ended')}</span>
      </div>
      {state === 'connecting' && <p className="text-sm text-mute" data-testid="call-connecting">{t('calls.connecting')}</p>}
      {state === 'error' && <p role="alert" className="rounded-md bg-lateBg p-2 text-sm text-lateInk" data-testid="call-error">{err ?? t('calls.failed')}</p>}
      {end.isError && <p role="alert" className="text-sm text-lateInk" data-testid="call-end-error">{errText(end.error, t)}</p>}
      <div ref={tilesRef} className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="call-tiles" />
      <div className="flex flex-wrap items-center gap-2" data-testid="call-controls">
        <button type="button" className="btn" data-testid="call-mic" disabled={state !== 'live'} onClick={() => void toggleMic()}>
          {micOn ? <Mic size={14} aria-hidden /> : <MicOff size={14} aria-hidden />}{t(micOn ? 'calls.mic_off' : 'calls.mic_on')}
        </button>
        {videoAllowed && (
          <button type="button" className="btn" data-testid="call-cam" disabled={state !== 'live'} onClick={() => void toggleCam()}>
            {camOn ? <Video size={14} aria-hidden /> : <VideoOff size={14} aria-hidden />}{t(camOn ? 'calls.cam_off' : 'calls.cam_on')}
          </button>
        )}
        {features.data?.screen_share && (
          <button type="button" className="btn" data-testid="call-share" disabled={state !== 'live'} onClick={() => void toggleShare()}>
            <MonitorUp size={14} aria-hidden />{t(shareOn ? 'calls.share_off' : 'calls.share_on')}
          </button>
        )}
        {mine && features.data?.recording && c.live && (
          <button type="button" className="btn" data-testid="call-record" disabled={egress.isPending}
            onClick={() => egress.mutate({ id: c.id, action: c.egress_active ? 'stop' : 'start' })}>
            {c.egress_active ? <Square size={14} aria-hidden /> : <Circle size={14} aria-hidden />}
            {t(c.egress_active ? 'calls.record_stop' : 'calls.record_start')}
          </button>
        )}
        <button type="button" className="btn" data-testid="call-leave" onClick={leave}><PhoneOff size={14} aria-hidden />{t('calls.leave')}</button>
        {mine && c.live && (
          <button type="button" className="btn btn-accent" data-testid="call-end" disabled={end.isPending}
            onClick={() => end.mutate({ id: c.id }, { onSuccess: () => { room.disconnect(); nav(-1); } })}>{t('calls.end')}</button>
        )}
      </div>
    </div>
  );
}
