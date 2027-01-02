import Capacitor
import UIKit

/// Native attachment save/share for Connect chat: writes the downloaded
/// bytes into the app Documents folder and presents the iOS share sheet
/// so the user can save to Files or send it on.
@objc(ConnectFilesPlugin)
public class ConnectFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ConnectFilesPlugin"
    public let jsName = "ConnectFiles"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)
    ]

    @objc func save(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? "download"
        let base64 = call.getString("base64") ?? ""
        guard let data = Data(base64Encoded: base64) else {
            call.reject("invalid base64 payload")
            return
        }
        do {
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            let url = docs.appendingPathComponent(name)
            try data.write(to: url, options: .atomic)
            DispatchQueue.main.async {
                if let vc = self.bridge?.viewController {
                    let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                    sheet.popoverPresentationController?.sourceView = vc.view
                    vc.present(sheet, animated: true)
                }
            }
            call.resolve(["uri": url.absoluteString, "saved": true])
        } catch {
            call.reject("save failed: \(error.localizedDescription)")
        }
    }
}
