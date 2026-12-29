package app.workspace.connect.calls;

import android.net.Uri;
import android.os.Bundle;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.DisconnectCause;
import android.telecom.TelecomManager;

/**
 * One self-managed ConnectionService connection for one Connect call
 * (packages 35 LiveKit / 42 TURN, point 9). The system call UI drives
 * answer/reject/disconnect/hold/mute here; every action is forwarded to
 * the Capacitor plugin, which mirrors it into the LiveKit room and the
 * ledger doors (join on answer, POST /calls/:id/end on decline/end).
 * Media itself never flows through Telecom: LiveKit owns the audio/video
 * once the call is answered, exactly as on iOS with CallKit.
 */
public class CallConnection extends Connection {

    public interface Listener {
        void onAction(String uuid, String action);
    }

    private final String uuid;
    private final Listener listener;

    public CallConnection(String uuid, String displayName, boolean video, Listener listener) {
        this.uuid = uuid;
        this.listener = listener;
        setConnectionCapabilities(
            Connection.CAPABILITY_MUTE
                | Connection.CAPABILITY_SUPPORT_HOLD
                | Connection.CAPABILITY_HOLD);
        setAudioModeIsVoip(true);
        setAddress(Uri.fromParts("connect", uuid, null), TelecomManager.PRESENTATION_ALLOWED);
        setCallerDisplayName(displayName, TelecomManager.PRESENTATION_ALLOWED);
        Bundle extras = new Bundle();
        extras.putBoolean(TelecomManager.EXTRA_START_CALL_WITH_VIDEO_STATE, video);
        setExtras(extras);
        setVideoState(video
            ? android.telecom.VideoProfile.STATE_BIDIRECTIONAL
            : android.telecom.VideoProfile.STATE_AUDIO_ONLY);
    }

    /** App-driven mute: mirror into the Telecom audio state and forward. */
    public void setMuted(boolean muted) {
        CallAudioState state = getCallAudioState();
        if (state != null) {
            setCallAudioState(new CallAudioState(muted, state.getRoute(), state.getSupportedRouteMask()));
        }
        // onCallAudioStateChanged forwards mute/unmute to the plugin.
    }

    public String uuid() {
        return uuid;
    }

    @Override
    public void onAnswer() {
        setActive();
        listener.onAction(uuid, "answer");
    }

    @Override
    public void onAnswer(int videoState) {
        onAnswer();
    }

    @Override
    public void onReject() {
        setDisconnected(new DisconnectCause(DisconnectCause.REJECTED));
        destroy();
        listener.onAction(uuid, "decline");
    }

    @Override
    public void onDisconnect() {
        setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
        destroy();
        listener.onAction(uuid, "end");
    }

    @Override
    public void onAbort() {
        setDisconnected(new DisconnectCause(DisconnectCause.CANCELED));
        destroy();
        listener.onAction(uuid, "end");
    }

    @Override
    public void onHold() {
        setOnHold();
        listener.onAction(uuid, "hold");
    }

    @Override
    public void onUnhold() {
        setActive();
        listener.onAction(uuid, "unhold");
    }

    @Override
    public void onCallAudioStateChanged(CallAudioState state) {
        super.onCallAudioStateChanged(state);
        if (state != null) {
            listener.onAction(uuid, state.isMuted() ? "mute" : "unmute");
            listener.onAction(uuid, "audio_route");
        }
    }

    /** Media joined (LiveKit room connected): ringing/dialing -> active. */
    public void reportConnected() {
        setActive();
    }

    /** End from the app side (remote end, ring timeout, failure). */
    public void endFromApp(String reason) {
        int cause = DisconnectCause.LOCAL;
        if ("declined".equals(reason)) cause = DisconnectCause.REJECTED;
        else if ("timeout".equals(reason)) cause = DisconnectCause.MISSED;
        else if ("remote".equals(reason)) cause = DisconnectCause.REMOTE;
        else if ("failed".equals(reason)) cause = DisconnectCause.ERROR;
        setDisconnected(new DisconnectCause(cause));
        destroy();
    }
}
