import AVFoundation
import CallKit
import Capacitor
import Foundation
import PushKit

/**
 * Capacitor plugin `NativeCalls` on iOS: CallKit + PushKit VoIP
 * (packages 35 LiveKit / 42 TURN, point 9). The web door is
 * apps/web/src/lib/nativeCalls.ts and the contract/state machine is
 * apps/connectmobile/src/native-calls.ts; Android implements the same
 * plugin name over ConnectionService.
 *
 * A VoIP push carries IDs only (call_id + route_id, the 99956 rule).
 * iOS requires the call to be reported to CallKit synchronously in the
 * PushKit handler, so `reportVoipWake` reports with the generic label
 * first and the web layer updates the name after auth. Answering in
 * the system UI authorizes the LiveKit join; declining/ending closes
 * the ledger call through POST /calls/:id/end. Work calls are never
 * written to Recents.
 */
@objc(NativeCallsPlugin)
public class NativeCallsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeCallsPlugin"
    public let jsName = "NativeCalls"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "reportIncomingCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startOutgoingCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportConnected", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMuted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setHeld", returnType: CAPPluginReturnPromise),
    ]

    private static let provider: CXProvider = {
        let config = CXProviderConfiguration()
        config.supportsVideo = true
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false
        config.iconTemplateImageData = nil
        return CXProvider(configuration: config)
    }()

    private let callController = CXCallController()
    private var pushRegistry: PKPushRegistry?

    override public func load() {
        Self.provider.setDelegate(self, queue: nil)
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        pushRegistry = registry
    }

    private func update(for displayName: String, video: Bool) -> CXCallUpdate {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: displayName)
        update.localizedCallerName = displayName
        update.hasVideo = video
        update.supportsHolding = true
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        return update
    }

    @objc func reportIncomingCall(_ call: CAPPluginCall) {
        guard let uuidString = call.getString("uuid"), let uuid = UUID(uuidString: uuidString) else {
            call.reject("uuid must be a UUID")
            return
        }
        let name = call.getString("displayName") ?? "Connect call"
        let video = call.getBool("video") ?? false
        Self.provider.reportNewIncomingCall(with: uuid, update: update(for: name, video: video)) { error in
            if let error = error {
                call.reject("CallKit refused the incoming call: \(error.localizedDescription)")
            } else {
                call.resolve()
            }
        }
    }

    @objc func startOutgoingCall(_ call: CAPPluginCall) {
        guard let uuidString = call.getString("uuid"), let uuid = UUID(uuidString: uuidString) else {
            call.reject("uuid must be a UUID")
            return
        }
        let name = call.getString("displayName") ?? "Connect call"
        let video = call.getBool("video") ?? false
        let handle = CXHandle(type: .generic, value: name)
        let action = CXStartCallAction(call: uuid, handle: handle)
        action.isVideo = video
        callController.request(CXTransaction(action: action)) { error in
            if let error = error {
                call.reject("CallKit refused the outgoing call: \(error.localizedDescription)")
            } else {
                Self.provider.reportOutgoingCall(with: uuid, startedConnectingAt: Date())
                call.resolve()
            }
        }
    }

    @objc func reportConnected(_ call: CAPPluginCall) {
        guard let uuidString = call.getString("uuid"), let uuid = UUID(uuidString: uuidString) else {
            call.reject("uuid must be a UUID")
            return
        }
        Self.provider.reportOutgoingCall(with: uuid, connectedAt: Date())
        call.resolve()
    }

    @objc func endCall(_ call: CAPPluginCall) {
        guard let uuidString = call.getString("uuid"), let uuid = UUID(uuidString: uuidString) else {
            call.reject("uuid must be a UUID")
            return
        }
        let reason: CXCallEndedReason
        switch call.getString("reason") ?? "ended" {
        case "declined": reason = .declinedElsewhere
        case "timeout": reason = .unanswered
        case "remote": reason = .remoteEnded
        case "failed": reason = .failed
        default: reason = .remoteEnded
        }
        Self.provider.reportCall(with: uuid, endedAt: Date(), reason: reason)
        call.resolve()
    }

    @objc func setMuted(_ call: CAPPluginCall) {
        guard let uuidString = call.getString("uuid"), let uuid = UUID(uuidString: uuidString) else {
            call.reject("uuid must be a UUID")
            return
        }
        let action = CXSetMutedCallAction(call: uuid, muted: call.getBool("muted") ?? false)
        callController.request(CXTransaction(action: action)) { _ in call.resolve() }
    }

    @objc func setHeld(_ call: CAPPluginCall) {
        guard let uuidString = call.getString("uuid"), let uuid = UUID(uuidString: uuidString) else {
            call.reject("uuid must be a UUID")
            return
        }
        let action = CXSetHeldCallAction(call: uuid, onHold: call.getBool("held") ?? false)
        callController.request(CXTransaction(action: action)) { _ in call.resolve() }
    }

    /// The stable system-call UUID of the connectmobile native-calls
    /// contract: the call id with version/variant bits set, so the wake,
    /// the web report and a replay all name the same system call.
    static func nativeCallUuid(_ callId: String) -> UUID? {
        guard UUID(uuidString: callId) != nil else { return nil }
        var hex = Array(callId.replacingOccurrences(of: "-", with: "").lowercased())
        guard hex.count == 32 else { return nil }
        hex[12] = "5"
        let variant = (Int(String(hex[16]), radix: 16) ?? 0) & 0x3 | 0x8
        hex[16] = Character(String(variant, radix: 16))
        let h = String(hex)
        let dashed = "\(h.prefix(8))-\(h.dropFirst(8).prefix(4))-\(h.dropFirst(12).prefix(4))-\(h.dropFirst(16).prefix(4))-\(h.dropFirst(20))"
        return UUID(uuidString: dashed)
    }

    private func emit(_ uuid: UUID, _ action: String) {
        notifyListeners("nativeCallAction", data: ["uuid": uuid.uuidString.lowercased(), "action": action])
    }
}

extension NativeCallsPlugin: CXProviderDelegate {
    public func providerDidReset(_ provider: CXProvider) {}

    public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        emit(action.callUUID, "answer")
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        emit(action.callUUID, "end")
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        emit(action.callUUID, action.isMuted ? "mute" : "unmute")
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
        emit(action.callUUID, action.isOnHold ? "hold" : "unhold")
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        emit(action.callUUID, "answer")
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        // LiveKit owns the media session once the call is answered; the
        // audio session activation is the system signal to join.
    }

    public func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {}
}

extension NativeCallsPlugin: PKPushRegistryDelegate {
    public func pushRegistry(
        _ registry: PKPushRegistry,
        didUpdate pushCredentials: PKPushCredentials,
        for type: PKPushType
    ) {
        // The VoIP token rides the same device registry as the APNs token
        // (POST /connect-mobile/push/register); the web layer registers it.
        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        notifyListeners("nativeCallVoipToken", data: ["token": token])
    }

    public func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        // IDs only: {type: call_incoming, call_id, route_id}. Anything
        // else is not a call wake and must not ring; a valid wake is
        // reported to CallKit synchronously, as iOS requires.
        let dict = payload.dictionaryPayload
        guard (dict["type"] as? String) == "call_incoming",
              let callId = dict["call_id"] as? String,
              let uuid = Self.nativeCallUuid(callId),
              (dict["route_id"] as? String) == "connect/calls/\(callId)"
        else {
            completion()
            return
        }
        Self.provider.reportNewIncomingCall(
            with: uuid, update: update(for: "Connect call", video: false)
        ) { _ in completion() }
        notifyListeners("nativeCallWake", data: ["call_id": callId, "route_id": "connect/calls/\(callId)"])
    }
}
