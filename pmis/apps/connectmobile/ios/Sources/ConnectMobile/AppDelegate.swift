import UIKit

/// Connect Mobile (item Connect Mobile, migration 9732): the minimal WKWebView shell of Sham PMIS Connect for the
/// App Store. Bundle id `app.sham.connect`. The shell only loads the Connect module of the production origin; every
/// feature stays server-side behind the mobile.features switch.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}
