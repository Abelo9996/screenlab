// Disposable simulator fixture. Read authorization only. Never start an audio session.
import UIKit
import AVFoundation

@main
final class PermissionProbe: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let state: String
        switch AVAudioApplication.shared.recordPermission {
        case .granted: state = "granted"
        case .denied: state = "denied"
        case .undetermined: state = "prompt"
        @unknown default: state = "unknown"
        }
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? state.write(to: url.appendingPathComponent("permission.txt"), atomically: true, encoding: .utf8)
        let window = UIWindow(frame: UIScreen.main.bounds)
        let label = UILabel(frame: window.bounds)
        label.text = state
        label.textAlignment = .center
        window.rootViewController = UIViewController()
        window.rootViewController?.view.addSubview(label)
        let request = UIButton(type: .system)
        request.setTitle("Ask for microphone", for: .normal)
        request.frame = CGRect(x: 24, y: 140, width: 280, height: 60)
        request.addAction(UIAction { _ in
            AVAudioApplication.requestRecordPermission { granted in
                DispatchQueue.main.async {
                    label.text = granted ? "Access granted" : "Access refused"
                }
            }
        }, for: .touchUpInside)
        window.rootViewController?.view.addSubview(request)
        self.window = window
        window.makeKeyAndVisible()
        return true
    }
}
