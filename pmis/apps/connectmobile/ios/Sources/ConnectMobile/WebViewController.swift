import UIKit
import WebKit

/// The single screen of the shell: a full-surface WKWebView on the Connect start path. The origin is the same one the
/// manifest and the TWA use; navigation outside the origin opens in the default browser so a sign-in or a document
/// never leaves the system browser trust boundary.
final class WebViewController: UIViewController, WKNavigationDelegate {
    /// The production origin. Replace before the first archive; it is the same value as the TWA host.
    static let origin = URL(string: "https://pmis.example.com")!
    static let startPath = "/connect/chat"

    private var webView: WKWebView!

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "ConnectMobile/0.1"
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.load(URLRequest(url: Self.origin.appendingPathComponent(Self.startPath)))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.host == Self.origin.host || navigationAction.navigationType != .linkActivated {
            decisionHandler(.allow)
        } else {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
        }
    }
}
