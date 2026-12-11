import ActivityKit
import Foundation
import Observation

@MainActor
@Observable
final class MarketLiveActivity {
    struct Preferences: Codable, Equatable {
        var display: MarketActivityAttributes.Display = .todayProfit
        var quoteId: String?
    }

    private typealias LiveCard = Activity<MarketActivityAttributes>
    private typealias Content = MarketActivityAttributes.ContentState

    private static let preferencesKey = "marketLiveActivityPreferences"

    var preferences: Preferences = UserDefaults.standard.data(forKey: preferencesKey)
        .flatMap { try? JSONDecoder().decode(Preferences.self, from: $0) } ?? Preferences() {
        didSet {
            UserDefaults.standard.set(try? JSONEncoder().encode(preferences), forKey: Self.preferencesKey)
        }
    }

    private(set) var isAvailable = ActivityAuthorizationInfo().areActivitiesEnabled
    private(set) var isRunning = false
    private(set) var isEnding = false
    private(set) var error: String?

    @ObservationIgnored private var activity: LiveCard?
    @ObservationIgnored private var pending: Content?
    @ObservationIgnored private var publication: Task<Void, Never>?
    @ObservationIgnored private var stateUpdates: Task<Void, Never>?

    func restore() {
        isAvailable = ActivityAuthorizationInfo().areActivitiesEnabled
        guard !isEnding else { return }
        if let activity, activity.activityState == .active || activity.activityState == .stale { return }
        adopt(LiveCard.activities.first { $0.activityState == .active || $0.activityState == .stale })
    }

    func canStart(from portfolio: Portfolio?) -> Bool {
        guard let portfolio else { return false }
        return preferences.display == .todayProfit ||
            portfolio.stocks.contains(where: { $0.id == preferences.quoteId })
    }

    func start(from portfolio: Portfolio?) {
        restore()
        guard isAvailable, !isEnding, !isRunning, let portfolio, canStart(from: portfolio) else { return }
        do {
            let started = try LiveCard.request(
                attributes: MarketActivityAttributes(),
                content: activityContent(snapshot(from: portfolio)),
                pushType: nil
            )
            adopt(started)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    func stop() async {
        guard let activity, !isEnding else { return }
        isEnding = true
        defer { isEnding = false }
        adopt(nil)
        pending = nil
        await publication?.value
        await activity.end(nil, dismissalPolicy: .immediate)
        error = nil
    }

    func publish(from portfolio: Portfolio?) {
        guard activity != nil, !isEnding, let portfolio else { return }
        pending = snapshot(from: portfolio)
        guard publication == nil else { return }
        publication = Task { [weak self] in await self?.drain() }
    }

    func waitForPublication() async {
        await publication?.value
    }

    private func drain() async {
        defer { publication = nil }
        while let content = pending, let activity {
            pending = nil
            let update = activityContent(content)
            let current = activity.content
            guard update.state != current.state || update.staleDate != current.staleDate else { continue }
            await activity.update(update)
        }
    }

    private func adopt(_ next: LiveCard?) {
        stateUpdates?.cancel()
        activity = next
        isRunning = next != nil
        guard let next else { return }
        stateUpdates = Task { [weak self] in
            for await state in next.activityStateUpdates {
                if Task.isCancelled { return }
                if state == .ended || state == .dismissed {
                    guard self?.activity?.id == next.id else { return }
                    self?.pending = nil
                    self?.adopt(nil)
                    return
                }
            }
        }
    }

    private func activityContent(_ state: Content) -> ActivityContent<Content> {
        let now = Date()
        let staleAt = state.quoteExpiresAt.flatMap { $0 > now ? $0 : nil }
        return ActivityContent(state: state, staleDate: staleAt)
    }

    private func snapshot(from portfolio: Portfolio) -> Content {
        switch preferences.display {
        case .todayProfit:
            let dataAt = portfolio.stocks.filter { $0.metrics?.cnyTodayProfit != nil }
                .compactMap { parseQuoteDate($0.quote?.dataAt) }.max()
            return Content(display: .todayProfit, quoteId: nil, name: nil, code: nil, currency: "CNY",
                           value: portfolio.summary.todayProfit, change: nil,
                           percent: portfolio.summary.todayProfitPercent, dataAt: dataAt)
        case .stock:
            let stock = portfolio.stocks.first { $0.id == preferences.quoteId }
            let quote = stock?.quote
            return Content(display: .stock, quoteId: stock?.id, name: stock?.name, code: stock?.code,
                           currency: quote?.currency ?? "CNY", value: quote?.latest, change: quote?.priceChange,
                           percent: quote?.changePercent, dataAt: parseQuoteDate(quote?.dataAt))
        }
    }
}
