package app.workspace.connect.calls;

import android.net.Uri;
import android.os.Bundle;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The ConnectionService for Connect calls (packages 35/42, point 9):
 * a self-managed phone account, so the system call UI rings, answers
 * and ends Connect calls like phone calls while LiveKit carries media.
 * One Connection per ledger call, keyed by the stable UUID the
 * connectmobile native-calls contract derives from the call id, so a
 * replayed IDs-only wake never rings twice. Declared in the manifest
 * with BIND_TELECOM_CONNECTION_SERVICE; only Telecom may bind it.
 */
public class CallConnectionService extends ConnectionService {

    private static final Map<String, CallConnection> CONNECTIONS = new ConcurrentHashMap<>();
    private static volatile CallConnection.Listener listener;

    public static void setListener(CallConnection.Listener l) {
        listener = l;
    }

    public static CallConnection connection(String uuid) {
        return CONNECTIONS.get(uuid);
    }

    public static void forget(String uuid) {
        CONNECTIONS.remove(uuid);
    }

    private CallConnection.Listener actions() {
        return (uuid, action) -> {
            if ("decline".equals(action) || "end".equals(action)) forget(uuid);
            CallConnection.Listener l = listener;
            if (l != null) l.onAction(uuid, action);
        };
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        Bundle extras = request.getExtras();
        String uuid = extras != null ? extras.getString(NativeCallsPlugin.EXTRA_UUID) : null;
        String name = extras != null ? extras.getString(NativeCallsPlugin.EXTRA_DISPLAY_NAME) : null;
        boolean video = extras != null && extras.getBoolean(NativeCallsPlugin.EXTRA_VIDEO, false);
        if (uuid == null) return Connection.createFailedConnection(
            new android.telecom.DisconnectCause(android.telecom.DisconnectCause.ERROR));
        CallConnection existing = CONNECTIONS.get(uuid);
        if (existing != null) return existing; // replayed wake: same system call
        CallConnection connection = new CallConnection(
            uuid, name != null ? name : "Connect call", video, actions());
        connection.setRinging();
        CONNECTIONS.put(uuid, connection);
        return connection;
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        Uri address = request.getAddress();
        String uuid = address != null ? address.getSchemeSpecificPart() : null;
        Bundle extras = request.getExtras();
        String name = extras != null ? extras.getString(NativeCallsPlugin.EXTRA_DISPLAY_NAME) : null;
        boolean video = extras != null && extras.getBoolean(NativeCallsPlugin.EXTRA_VIDEO, false);
        if (uuid == null) return Connection.createFailedConnection(
            new android.telecom.DisconnectCause(android.telecom.DisconnectCause.ERROR));
        CallConnection existing = CONNECTIONS.get(uuid);
        if (existing != null) return existing;
        CallConnection connection = new CallConnection(
            uuid, name != null ? name : "Connect call", video, actions());
        connection.setDialing();
        CONNECTIONS.put(uuid, connection);
        return connection;
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        Bundle extras = request.getExtras();
        String uuid = extras != null ? extras.getString(NativeCallsPlugin.EXTRA_UUID) : null;
        if (uuid != null) {
            forget(uuid);
            CallConnection.Listener l = listener;
            if (l != null) l.onAction(uuid, "end");
        }
    }
}
