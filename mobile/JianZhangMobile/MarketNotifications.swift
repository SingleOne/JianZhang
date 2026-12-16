import Observation
import UIKit
import UserNotifications

struct AlertCondition: Codable, Identifiable, Equatable {
    enum Metric: String, Codable, CaseIterable {
        case price, changePercent, profitPercent

        var title: String {
            switch self {
            case .price: "股价"
            case .changePercent: "当日涨幅"
            case .profitPercent: "持仓收益率"
            }
        }
    }

    enum Comparison: String, Codable, CaseIterable {
        case gte, lte

        var title: String { self == .gte ? "达到或高于" : "达到或低于" }
    }

    let id: String
    let metric: Metric
    let comparison: Comparison
    let target: Double
    let enabled: Bool

    private enum CodingKeys: String, CodingKey {
        case id, metric, target, enabled
        case comparison = "operator"
    }
}

struct AlertStopLossRule: Codable {
    enum Mode: String, Codable, CaseIterable {
        case trailingClose, trailingHigh, fixedCost

        var title: String {
            switch self {
            case .trailingClose: "收盘价跟踪"
            case .trailingHigh: "最高价跟踪"
            case .fixedCost: "固定成本"
            }
        }
    }

    let mode: Mode
    let percent: Double
    let referencePrice: Double
    let resetId: String?
    let startedAt: String?
    let quoteDate: String?
}

struct BatchAlertSettings: Codable, Equatable {
    let priceEnabled: Bool
    let floatingEnabled: Bool
    let floatingThreshold: Double
    let buyTargets: [Double]
    let sellTargets: [Double]
}

struct MarketAlertRule: Decodable, Identifiable {
    enum Direction: String, Decodable, Hashable {
        case up, down
    }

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
    let direction: Direction?
    let triggeredAt: String?

    var triggeredDirection: Direction? {
        switch status {
        case .triggered: direction
        case .profit: .up
        case .loss: .down
        case .armed, .handled, .disabled: nil
        }
    }
}

struct MarketAlertEvent: Codable, Identifiable, Sendable {
    let id: String
    let quoteId: String
    let title: String
    let body: String
    let triggeredAt: String
    var readAt: Date?

    var isRead: Bool { readAt != nil }

    var ruleID: String? {
        // The kernel encodes notification IDs as [rule ID, trigger time].
        (try? JSONDecoder().decode([String].self, from: Data(id.utf8)))?.first
    }
}

@MainActor
@Observable
final class MarketNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MarketNotifications()

    private let center = UNUserNotificationCenter.current()
    private(set) var authorization: UNAuthorizationStatus?
    private(set) var error: String?

    private var canPost: Bool {
        authorization == .authorized || authorization == .provisional || authorization == .ephemeral
    }

    struct OpenRequest: Equatable {
        let quoteId: String
        let eventId: String
    }

    var pendingAlert: OpenRequest?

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
        guard canPost else { return }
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

    func postEastmoneyVerification() async {
        await updateAuthorization()
        if authorization == .notDetermined {
            await requestAuthorization()
        }
        guard canPost else { return }

        let content = UNMutableNotificationContent()
        content.title = "东方财富需要安全验证"
        content.body = "请在验证码窗口完成滑动验证，以恢复行情。"
        content.sound = .default
        let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        do {
            try await center.add(request)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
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
        let eventId = response.notification.request.identifier
        await MainActor.run { pendingAlert = OpenRequest(quoteId: quoteId, eventId: eventId) }
    }
}

final class NotificationAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = MarketNotifications.shared
        return true
    }
}
