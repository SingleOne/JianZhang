import Observation
import UIKit
import UserNotifications

struct MarketAlertRule: Decodable, Identifiable {
    enum Status: String, Decodable {
        case armed, triggered, handled, disabled
        case profit = "profit-triggered"
        case loss = "loss-triggered"

        var title: String {
            switch self {
            case .armed: "监控中"
            case .triggered: "已触发"
            case .handled: "已处理"
            case .disabled: "已停用"
            case .profit: "浮盈触发"
            case .loss: "浮亏触发"
            }
        }
    }

    let id: String
    let quoteId: String
    let title: String
    let detail: String
    let status: Status
    let triggeredAt: String?
}

struct MarketAlertEvent: Codable, Identifiable, Sendable {
    let id: String
    let quoteId: String
    let title: String
    let body: String
    let triggeredAt: String
}

@MainActor
@Observable
final class MarketNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MarketNotifications()

    private let center = UNUserNotificationCenter.current()
    private(set) var authorization: UNAuthorizationStatus?
    private(set) var error: String?
    var pendingQuoteId: String?

    func updateAuthorization() async {
        authorization = await center.notificationSettings().authorizationStatus
    }

    func requestAuthorization() async {
        do {
            _ = try await center.requestAuthorization(options: [.alert, .sound])
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        await updateAuthorization()
    }

    func post(_ events: [MarketAlertEvent]) async {
        await updateAuthorization()
        guard authorization == .authorized || authorization == .provisional ||
                authorization == .ephemeral else { return }
        var failure: String?
        for event in events {
            let content = UNMutableNotificationContent()
            content.title = event.title
            content.body = event.body
            content.sound = .default
            content.threadIdentifier = event.quoteId
            content.userInfo = ["quoteId": event.quoteId]
            let request = UNNotificationRequest(identifier: event.id, content: content, trigger: nil)
            do {
                try await center.add(request)
            } catch {
                failure = error.localizedDescription
            }
        }
        error = failure
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let quoteId = response.notification.request.content.userInfo["quoteId"] as? String else { return }
        await MainActor.run { pendingQuoteId = quoteId }
    }
}

final class NotificationAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = MarketNotifications.shared
        return true
    }
}
