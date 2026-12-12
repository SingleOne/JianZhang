import Foundation

struct MarketIndexCatalog: Decodable, Sendable {
    struct Option: Decodable, Identifiable, Sendable {
        let id: String
        let quoteId: String
        let code: String
        let name: String
        let market: String

        var quoteTarget: MarketQuoteTarget {
            MarketQuoteTarget(quoteId: quoteId, code: code, name: name, market: market)
        }
    }

    static let markets = [(id: "CN", title: "A 股"), (id: "HK", title: "港股"), (id: "US", title: "美股")]

    let defaults: [String]
    let options: [Option]
}

struct MarketIndexSelection: Codable, Sendable {
    static let filename = "jianzhang-market-indices.json"

    var version = 1
    let gistId: String
    let marketIndexIds: [String]
    let updatedAt: Int64
}

struct WatchlistOrder: Codable, Sendable {
    static let filename = "jianzhang-watchlist-order.json"

    var version = 1
    let gistId: String
    let quoteIds: [String]
    let updatedAt: Int64
}

struct MarketOverviewSnapshot: Codable {
    var distribution: MarketDistributionSummary?
    var funds: MarketFundsSummary?
    var turnover: MarketTurnoverHistory?
}

struct MarketDistributionSummary: Codable, Sendable {
    struct Bucket: Codable, Identifiable, Sendable {
        let label: String
        let range: String
        let direction: String
        let count: Int

        var id: String { label }
    }

    let tradingDate: String
    let rising: Int
    let falling: Int
    let flat: Int
    let limitUp: Int
    let limitDown: Int
    let buckets: [Bucket]
}

struct MarketFundsSummary: Codable, Sendable {
    let tradingDate: String
    let totalVolumeLots: Double?
    let totalTurnoverAmount: Double?
    let mainInflow: Double
    let mainOutflow: Double
    let mainNetInflow: Double
}

struct MarketTurnoverQuery: Decodable, Sendable {
    let shanghai: String
    let shenzhen: String
    let limit: Int
}

struct MarketTurnoverHistory: Codable, Sendable {
    struct Point: Codable, Identifiable, Sendable {
        let date: String
        let amount: Double

        var id: String { date }
        var hundredMillions: Double { amount / 100_000_000 }
    }

    let source: QuoteSource
    let fetchedAt: String
    let ranges: [Int]
    let points: [Point]

    var sourceLabel: String {
        switch source {
        case .eastmoney: "东方财富历史行情"
        case .eastmoneyMirror: "东方财富历史行情（镜像）"
        case .tencent: "腾讯近五日分时"
        }
    }
}

struct PortfolioLedgerRow: Decodable, Identifiable {
    let id: String
    let quoteId: String
    let stockName: String
    let stockCode: String
    let accountId: String
    let accountName: String
    let currency: String
    let market: String
    let occurredAt: String
    let isTrade: Bool?
    let title: String
    let note: String?
    let boundary: Portfolio.LedgerTrade.PositionBoundary?
    let purpose: String?
    let price: Double?
    let quantity: Double?
    let fees: Double?
    let cash: Double?
    let before: Double?
    let after: Double?

    var stockIdentity: String { stockName + " · " + stockCode }

    var displayTime: String { occurredAt.replacingOccurrences(of: "T", with: " ").prefix(16).description }
}

struct ProfitCalendarPeriod: Encodable {
    let start: String
    let months: Int
    let now: String
}

struct ProfitCalendarPlan: Decodable {
    let quoteIds: [String]
    let limit: Int
}

struct ProfitCalendarResult: Decodable {
    struct Day: Decodable, Identifiable {
        let date: String
        let value: Double?
        let hasRecord: Bool

        var id: String { date }
    }

    struct Month: Decodable, Identifiable {
        let month: String
        let amount: Double?
        let hasMissingData: Bool?

        var id: String { month }
    }

    struct Total: Decodable {
        let amount: Double?
        let hasMissingData: Bool
    }

    let today: String
    let days: [Day]
    let months: [Month]
    let total: Total
}
