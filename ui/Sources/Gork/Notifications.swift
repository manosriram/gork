import Foundation
import UserNotifications

/// Mac notifications for reminders and finished tasks. Needs the app bundle (`make app`); under plain
/// `swift run` there's no bundle and UNUserNotificationCenter would crash, so notifications are skipped.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    /// Called when a notification is clicked: (bot id, conversation id), or nil for reminders (no chat).
    var onOpen: ((String?, Int?) -> Void)?

    private var center: UNUserNotificationCenter? {
        Bundle.main.bundleURL.pathExtension == "app" ? UNUserNotificationCenter.current() : nil
    }

    func setUp() {
        guard let center else { return }
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    func post(task: GorkTask, run: TaskRun, botName: String) {
        guard let center else { return }
        let c = UNMutableNotificationContent()
        if task.action == "remind" {
            c.title = task.title
            c.body = MarkdownBlock.plain(run.summary)
        } else {
            c.title = run.status == "ok" ? "\(botName) · \(task.title)" : "\(botName) couldn't finish \(task.title)"
            c.body = String(MarkdownBlock.plain(run.summary).prefix(240))
        }
        c.sound = .default
        c.userInfo = ["bot": task.bot_id, "conversation": run.conversation_id ?? -1]
        center.add(UNNotificationRequest(identifier: "run-\(run.id)", content: c, trigger: nil))
    }

    func post(approval a: Approval) {
        guard let center else { return }
        let c = UNMutableNotificationContent()
        c.title = "\(a.bot_name) needs your OK"
        c.body = a.reason.isEmpty ? a.command : "\(a.reason)\n\(a.command)"
        c.sound = .default
        c.userInfo = ["bot": a.bot_id, "conversation": a.conversation_id]
        center.add(UNNotificationRequest(identifier: "approval-\(a.id)", content: c, trigger: nil))
    }

    // Show banners even while Gork is the front app.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let bot = info["bot"] as? String
        let convo = (info["conversation"] as? Int).flatMap { $0 >= 0 ? $0 : nil }
        await MainActor.run { onOpen?(bot, convo) }
    }
}
