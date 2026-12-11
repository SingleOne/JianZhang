import Foundation

struct QuoteRefreshSettings: Codable, Equatable, Sendable {
    enum Scope: String, Codable, CaseIterable, Sendable {
        case all, priority

        var title: String {
            switch self {
            case .all: "全部自选"
            case .priority: "仅重点关注"
            }
        }
    }

    static let intervalRange = 3.0...300.0
    static let defaults = Self(enabled: true, scope: .all, prioritySeconds: 5, regularSeconds: 10)

    var enabled: Bool
    var scope: Scope
    var prioritySeconds: Double
    var regularSeconds: Double

    var automaticGroups: Set<QuoteRefreshGroup> {
        guard enabled else { return [] }
        return scope == .priority ? [.priority] : [.priority, .regular]
    }

    var normalized: Self {
        var settings = self
        settings.prioritySeconds = min(Self.intervalRange.upperBound, max(Self.intervalRange.lowerBound, prioritySeconds))
        settings.regularSeconds = min(Self.intervalRange.upperBound, max(Self.intervalRange.lowerBound, regularSeconds))
        return settings
    }
}

enum QuoteRefreshGroup: CaseIterable, Hashable, Sendable {
    case priority, regular
}

struct QuoteRefreshSchedule {
    private let settings: QuoteRefreshSettings
    private var deadlines: [QuoteRefreshGroup: ContinuousClock.Instant]

    init(settings: QuoteRefreshSettings, now: ContinuousClock.Instant) {
        self.settings = settings
        deadlines = Dictionary(uniqueKeysWithValues: settings.automaticGroups.map { ($0, now) })
    }

    var nextDeadline: ContinuousClock.Instant? { deadlines.values.min() }

    mutating func groupsDue(at now: ContinuousClock.Instant) -> Set<QuoteRefreshGroup> {
        let cutoff = now.advanced(by: .milliseconds(50))
        let due = Set(deadlines.filter { $0.value <= cutoff }.keys)
        for group in due {
            let seconds = group == .priority ? settings.prioritySeconds : settings.regularSeconds
            deadlines[group] = now.advanced(by: .seconds(seconds))
        }
        return due
    }
}
