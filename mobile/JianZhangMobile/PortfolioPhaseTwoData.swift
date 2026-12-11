import Foundation

struct MarketDistributionSummary: Decodable, Sendable {
    struct Bucket: Decodable, Identifiable, Sendable {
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

struct MarketFundsSummary: Decodable, Sendable {
    let tradingDate: String
    let totalVolumeLots: Double?
    let totalTurnoverAmount: Double?
    let mainInflow: Double
    let mainOutflow: Double
    let mainNetInflow: Double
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
