package app.workspace.connect.calls;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Capacitor plugin `NativeCalls` on Android: ConnectionService
 * (packages 35 LiveKit / 42 TURN, point 9). The web door is
 * apps/web/src/lib/nativeCalls.ts and the contract/state machine is
 * apps/connectmobile/src/native-calls.ts; iOS implements the same
 * plugin name over CallKit. The phone account is self-managed and
 * registered once; an incoming call is reported through
 * TelecomManager.addNewIncomingCall before any media joins, and system
 * UI actions come back as `nativeCallAction` events. The wake that
 * leads here carries IDs only -- the display name is fetched after
 * auth by the web layer and handed in, never read from the push.
 */
@CapacitorPlugin(
    name = "NativeCalls",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "phone", strings = { Manifest.permission.MANAGE_OWN_CALLS })
    })
public class NativeCallsPlugin extends Plugin {

    static final String EXTRA_UUID = "connect.uuid";
    static final String EXTRA_DISPLAY_NAME = "connect.displayName";
    static final String EXTRA_VIDEO = "connect.video";
    private static final String ACCOUNT_ID = "connect-calls";

    private PhoneAccountHandle accountHandle() {
        Context context = getContext();
        TelecomManager telecom = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
        ComponentName component = new ComponentName(context, CallConnectionService.class);
        PhoneAccountHandle handle = new PhoneAccountHandle(component, ACCOUNT_ID);
        PhoneAccount account = PhoneAccount.builder(handle, "Connect calls")
            .setCapabilities(
                PhoneAccount.CAPABILITY_SELF_MANAGED
                    | PhoneAccount.CAPABILITY_SUPPORTS_VIDEO_CALLING)
            .setShortDescription("Connect voice and video calls")
            .build();
        telecom.registerPhoneAccount(account);
        return handle;
    }

    @Override
    public void load() {
        CallConnectionService.setListener((uuid, action) -> {
            JSObject event = new JSObject();
            event.put("uuid", uuid);
            event.put("action", action);
            notifyListeners("nativeCallAction", event);
        });
    }

    private Bundle extras(PluginCall call) {
        Bundle extras = new Bundle();
        extras.putString(EXTRA_UUID, call.getString("uuid"));
        extras.putString(EXTRA_DISPLAY_NAME, call.getString("displayName", "Connect call"));
        extras.putBoolean(EXTRA_VIDEO, Boolean.TRUE.equals(call.getBoolean("video", false)));
        return extras;
    }

    @PluginMethod
    public void reportIncomingCall(PluginCall call) {
        if (getPermissionState("phone") != PermissionState.GRANTED) {
            requestPermissionForAlias("phone", call, "reportIncomingCall");
            return;
        }
        Context context = getContext();
        TelecomManager telecom = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
        Bundle extras = new Bundle();
        extras.putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, extras(call));
        telecom.addNewIncomingCall(accountHandle(), extras);
        call.resolve();
    }

    @PluginMethod
    public void startOutgoingCall(PluginCall call) {
        if (getPermissionState("phone") != PermissionState.GRANTED) {
            requestPermissionForAlias("phone", call, "startOutgoingCall");
            return;
        }
        Context context = getContext();
        TelecomManager telecom = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
        Bundle extras = new Bundle();
        extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, accountHandle());
        extras.putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, extras(call));
        extras.putBoolean(
            TelecomManager.EXTRA_START_CALL_WITH_VIDEO_STATE,
            Boolean.TRUE.equals(call.getBoolean("video", false)));
        telecom.placeCall(Uri.fromParts("connect", call.getString("uuid"), null), extras);
        call.resolve();
    }

    @PluginMethod
    public void reportConnected(PluginCall call) {
        CallConnection connection = CallConnectionService.connection(call.getString("uuid"));
        if (connection != null) connection.reportConnected();
        call.resolve();
    }

    @PluginMethod
    public void endCall(PluginCall call) {
        String uuid = call.getString("uuid");
        CallConnection connection = CallConnectionService.connection(uuid);
        if (connection != null) connection.endFromApp(call.getString("reason", "ended"));
        CallConnectionService.forget(uuid);
        call.resolve();
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        CallConnection connection = CallConnectionService.connection(call.getString("uuid"));
        if (connection != null && connection.getCallAudioState() != null) {
            connection.setMuted(Boolean.TRUE.equals(call.getBoolean("muted", false)));
        }
        call.resolve();
    }

    @PluginMethod
    public void setHeld(PluginCall call) {
        CallConnection connection = CallConnectionService.connection(call.getString("uuid"));
        if (connection != null) {
            if (Boolean.TRUE.equals(call.getBoolean("held", false))) connection.onHold();
            else connection.onUnhold();
        }
        call.resolve();
    }
}
