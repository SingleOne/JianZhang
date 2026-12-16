import Foundation
import JavaScriptCore

enum MobileError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let text): text
        }
    }
}

actor PortfolioKernel {
    private var context: JSContext?
    private let scriptURL: URL?

    init(scriptURL: URL? = nil) {
        self.scriptURL = scriptURL
    }

    func evaluate(_ ledger: String, quotes: [MarketQuote], pending: [MobileLedgerChange] = [],
                  alertState: String = "{}", freshQuoteIds: Set<String> = [],
                  watchlistOrder: WatchlistOrder? = nil) throws -> Portfolio {
        let quoteJson = String(decoding: try JSONEncoder().encode(quotes), as: UTF8.self)
        let pendingJson = String(decoding: try JSONEncoder().encode(pending), as: UTF8.self)
        let result = try string("calculate", arguments: [
            ledger, quoteJson, pendingJson, alertState, Array(freshQuoteIds), try encoded(watchlistOrder)
        ])
        return try JSONDecoder().decode(Portfolio.self, from: Data(result.utf8))
    }

    func prepareTrade(_ draftJson: String, ledger: String, pending: [MobileLedgerChange],
                      quotes: [MarketQuote]) throws -> MobileLedgerChange {
        let result = try string("queueTrade", arguments: [ledger, try encoded(pending), draftJson, try encoded(quotes)])
        return try JSONDecoder().decode(MobileLedgerChange.self, from: Data(result.utf8))
    }

    func stockLedger(_ ledger: String, pending: [MobileLedgerChange], quoteId: String) throws -> Portfolio.StockLedger {
        let pendingJson = String(decoding: try JSONEncoder().encode(pending), as: UTF8.self)
        let result = try string("stockLedger", arguments: [ledger, pendingJson, quoteId])
        return try JSONDecoder().decode(Portfolio.StockLedger.self, from: Data(result.utf8))
    }

    func marketOpenQuoteIds(_ quoteIds: [String], calendar: String, now: Date = Date()) throws -> Set<String> {
        let result = try string("marketOpenQuoteIds", arguments: [
            calendar, quoteIds, now.timeIntervalSince1970 * 1000
        ])
        return Set(try JSONDecoder().decode([String].self, from: Data(result.utf8)))
    }

    func marketIndexCatalog() throws -> MarketIndexCatalog {
        try decoded("marketIndexCatalog", arguments: [])
    }

    func orderWatchlistIds(_ current: [String], requested: [String]) throws -> [String] {
        try decoded("orderWatchlistIds", arguments: [current, requested])
    }

    func readMarketDistribution(_ data: Data) throws -> MarketDistributionSummary {
        try decoded("readMarketDistribution", arguments: [String(decoding: data, as: UTF8.self)])
    }

    func readMarketFunds(_ data: Data) throws -> MarketFundsSummary {
        try decoded("readMarketFunds", arguments: [String(decoding: data, as: UTF8.self)])
    }

    func marketFundsQuoteIDs() throws -> String {
        try string("marketFundsQuoteIDs", arguments: [])
    }

    func marketTurnoverQuery() throws -> MarketTurnoverQuery {
        try decoded("marketTurnoverQuery", arguments: [])
    }

    func readEastmoneyDailyTurnover(_ data: Data, quoteId: String) throws -> [MarketTurnoverHistory.Point] {
        try decoded("readEastmoneyDailyTurnover", arguments: [String(decoding: data, as: UTF8.self), quoteId])
    }

    func readTencentMarketTurnover(_ data: Data, symbol: String) throws -> [MarketTurnoverHistory.Point] {
        try decoded("readTencentMarketTurnover", arguments: [String(decoding: data, as: UTF8.self), symbol])
    }

    func marketTurnoverHistory(_ shanghai: [MarketTurnoverHistory.Point], _ shenzhen: [MarketTurnoverHistory.Point],
                               source: QuoteSource, asOf: Date) throws -> MarketTurnoverHistory {
        try decoded("marketTurnoverHistory", arguments: [
            try encoded(shanghai), try encoded(shenzhen), source.rawValue, asOf.timeIntervalSince1970 * 1000
        ])
    }

    func portfolioLedger(_ ledger: String, pending: [MobileLedgerChange]) throws -> [PortfolioLedgerRow] {
        try decoded("readPortfolioLedger", arguments: [ledger, try encoded(pending)])
    }

    func profitCalendarPlan(_ ledger: String, pending: [MobileLedgerChange],
                            period: ProfitCalendarPeriod) throws -> ProfitCalendarPlan {
        try decoded("readProfitCalendarPlan", arguments: [ledger, try encoded(pending), try encoded(period)])
    }

    func profitCalendar(_ ledger: String, pending: [MobileLedgerChange], period: ProfitCalendarPeriod,
                        quotes: [MarketQuote], history: [String: [StockChartData.Bar]]) throws -> ProfitCalendarResult {
        try decoded("readProfitCalendar", arguments: [
            ledger, try encoded(pending), try encoded(period), try encoded(quotes), try encoded(history)
        ])
    }

    private func encoded(_ value: some Encodable) throws -> String {
        String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    }

    private func decoded<T: Decodable>(_ function: String, arguments: [Any]) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(try string(function, arguments: arguments).utf8))
    }

    func readStockChart(_ data: Data, chart: StockChartRequest, endpoint: StockChartEndpoint,
                        calendar: String) throws -> StockChartData {
        let request = String(decoding: try JSONEncoder().encode(chart), as: UTF8.self)
        let result = try string("readStockChart", arguments: [
            String(decoding: data, as: UTF8.self), request, endpoint.feed.rawValue,
            endpoint.source.rawValue, endpoint.symbol, calendar
        ])
        return try JSONDecoder().decode(StockChartData.self, from: Data(result.utf8))
    }

    func chartRefreshInterval(_ period: StockChartPeriod) throws -> Duration {
        let result = try string("chartRefreshSeconds", arguments: [period.rawValue])
        guard let seconds = Double(result), seconds.isFinite, seconds > 0 else {
            throw MobileError.message("图表刷新周期无效")
        }
        return .seconds(seconds)
    }

    func eastmoneyQuoteFields() throws -> String {
        try string("eastmoneyQuoteFields", arguments: [])
    }

    func stockSearchURL(_ query: String) throws -> URL {
        let value = try string("eastmoneyStockSearchURL", arguments: [query])
        guard let url = URL(string: value) else { throw MobileError.message("无法构建股票搜索请求") }
        return url
    }

    func readStockSearch(_ data: Data) throws -> [StockSearchResult] {
        let result = try string("readStockSearch", arguments: [String(decoding: data, as: UTF8.self)])
        return try JSONDecoder().decode([StockSearchResult].self, from: Data(result.utf8))
    }

    func readTencentQuotes(_ quotes: [QuoteClient.TencentQuote]) throws -> [MarketQuote] {
        let json = String(decoding: try JSONEncoder().encode(quotes), as: UTF8.self)
        let result = try string("readTencentQuotes", arguments: [json])
        return try JSONDecoder().decode([MarketQuote].self, from: Data(result.utf8))
    }

    func readEastmoneyQuotes(_ data: Data, source: QuoteSource) throws -> [MarketQuote] {
        let result = try string("readEastmoneyQuotes", arguments: [String(decoding: data, as: UTF8.self), source.rawValue])
        return try JSONDecoder().decode([MarketQuote].self, from: Data(result.utf8))
    }

    func readMobileBackup(_ data: Data) throws -> MobileBackup {
        try decoded("readMobileBackup", arguments: [String(decoding: data, as: UTF8.self)])
    }

    struct BackupChanges: Encodable {
        let trades: [MobileLedgerChange]
        let marketIndexIds: [String]?
        let watchlistOrder: WatchlistOrder?
    }

    struct UpdatedBackup: Decodable, Sendable {
        let content: String
        let canonicalContent: String
        let generatedAt: String
    }

    func updateMobileBackup(_ data: Data, changes: BackupChanges) throws -> UpdatedBackup? {
        try decoded("updateMobileBackup", arguments: [String(decoding: data, as: UTF8.self), try encoded(changes)])
    }

    func stockFundsFlowURL(_ quoteId: String, mirror: Bool) throws -> URL {
        let value = try string("stockFundsFlowURL", arguments: [quoteId, mirror])
        guard let url = URL(string: value) else { throw MobileError.message("资金流向地址无效") }
        return url
    }

    func readStockFundsFlow(_ data: Data, quoteId: String) throws -> StockFundsFlow {
        try decoded("readStockFundsFlow", arguments: [quoteId, String(decoding: data, as: UTF8.self)])
    }

    func deriveKey(password: String, salt: Data) throws -> Data {
        let result = try call("deriveBackupKey", arguments: [Array(password.utf8), Array(salt)])
        guard let bytes = result.toArray() as? [UInt8], bytes.count == 32 else {
            throw MobileError.message("无法生成备份解密密钥")
        }
        return Data(bytes)
    }

    private func string(_ function: String, arguments: [Any]) throws -> String {
        let result = try call(function, arguments: arguments)
        guard result.isString, let value = result.toString() else {
            throw MobileError.message("收益内核返回了无效结果")
        }
        return value
    }

    private func call(_ function: String, arguments: [Any]) throws -> JSValue {
        let runtime = try loadContext()
        runtime.exception = nil
        let result = runtime.objectForKeyedSubscript("jianzhang")?
            .invokeMethod(function, withArguments: arguments)
        if let exception = runtime.exception, !exception.isUndefined {
            throw MobileError.message(exception.toString() ?? "收益内核运行失败")
        }
        guard let result, !result.isUndefined else {
            throw MobileError.message("收益内核返回了空结果")
        }
        return result
    }

    private func loadContext() throws -> JSContext {
        if let context { return context }
        guard let url = scriptURL ?? Bundle.main.url(forResource: "portfolio-kernel", withExtension: "js"),
              let runtime = JSContext() else {
            throw MobileError.message("找不到收益内核")
        }
        runtime.evaluateScript(try String(contentsOf: url, encoding: .utf8), withSourceURL: url)
        if let exception = runtime.exception, !exception.isUndefined {
            throw MobileError.message(exception.toString() ?? "收益内核加载失败")
        }
        context = runtime
        return runtime
    }
}

struct Portfolio: Decodable {
    let exportedAt: String
    let summary: Summary
    let quoteRefreshSettings: QuoteRefreshSettings?
    let quoteMarketCalendar: String
    let alertState: String
    let alertRules: [MarketAlertRule]
    let alertEvents: [MarketAlertEvent]
    let stocks: [Stock]
    let supportsTrading: Bool
    let hasTradingFeeSettings: Bool
    let marketIndexIds: [String]?
    let watchlistOrderChangedAt: Int64?
    let acknowledgedTradeIDs: [String]
    let tradeConflicts: [TradeConflict]

    var triggeredAlertDirections: [String: Set<MarketAlertRule.Direction>] {
        var directions: [String: Set<MarketAlertRule.Direction>] = [:]
        for rule in alertRules {
            if let direction = rule.triggeredDirection {
                directions[rule.quoteId, default: []].insert(direction)
            }
        }
        return directions
    }

    var holdings: [Stock] {
        stocks.filter(\.hasPosition).sorted { a, b in
            let left = a.metrics?.cnyTodayProfit ?? -.infinity
            let right = b.metrics?.cnyTodayProfit ?? -.infinity
            if left == right { return a.name < b.name }
            return left > right
        }
    }

    struct TradeConflict: Decodable, Identifiable {
        let id: String
        let quoteId: String
        let reason: String
    }

    struct TradeAccount: Decodable, Identifiable {
        let id: String
        let name: String
    }

    struct Summary: Decodable {
        let marketValue: Double?
        let costBasis: Double?
        let todayProfit: Double?
        let todayProfitPercent: Double?
        let totalProfit: Double?
        let profitPercent: Double?
        let positionCount: Int
        let unconvertedPositionCount: Int
    }

    struct Stock: Decodable, Identifiable {
        struct Position: Decodable {
            let quantity: Double
            let cost: Double?
            let currency: String
            let holdingDays: Int?
        }

        let quoteId: String
        let name: String
        let code: String
        let market: String?
        let hasPosition: Bool
        let position: Position?
        let isPriority: Bool
        let quote: MarketQuote?
        let quoteStatus: QuoteStatus
        let metrics: Metrics?
        let tradeRecordCount: Int
        let hasBatchHistory: Bool
        let closedProfit: Double?
        let tradeAccounts: [TradeAccount]
        let tBatches: [TBatch]
        var profitAlertSupported: Bool? = nil
        var alertConditions: [AlertCondition]? = nil
        var stopLossRule: AlertStopLossRule? = nil

        var id: String { quoteId }
        var refreshGroup: QuoteRefreshGroup { isPriority ? .priority : .regular }
    }

    struct TBatch: Decodable, Identifiable {
        enum Direction: String, Decodable {
            case forward
            case reverse
        }

        struct Level: Decodable, Identifiable {
            let id: Int
            let targetPercent: Double
            let quantity: Double
            let targetPrice: Double?
            let expectedProfit: Double?
        }

        let id: String
        let sequence: Int
        let tradeCount: Int
        let accountNames: [String]
        let currency: String
        let direction: Direction
        let remainingQuantity: Double
        let averageCost: Double?
        let realizedProfit: Double
        let floatingProfit: Double?
        let canSettle: Bool
        let settlementProfit: Double
        let alertSettings: BatchAlertSettings?
        let buyLevels: [Level]
        let sellLevels: [Level]

        var title: String {
            "\(direction == .reverse ? "反 T" : "正 T") #\(sequence)"
        }
    }

    struct StockLedger: Decodable {
        let trades: [LedgerTrade]
        let activeBatchTrades: [String: [TradeDetails]]
        let history: [SettledBatch]
    }

    struct TradeDetails: Decodable, Identifiable {
        let id: String
        let accountId: String
        let accountName: String
        let side: TradeDraft.Side
        let price: Double
        let quantity: Double
        let fees: Double
        let currency: String
        let tradedAt: String
        let note: String

        var identity: String { "\(accountId):\(id)" }
    }

    struct LedgerTrade: Decodable, Identifiable {
        enum PositionBoundary: String, Decodable {
            case opening, closing

            var title: String { self == .opening ? "建仓" : "清仓" }
        }

        struct Allocation: Decodable {
            let purpose: TradeDraft.Purpose
            let quantity: Double
            let sequence: Int?
            let direction: TBatch.Direction?

            var title: String {
                guard let sequence else { return purpose.title }
                return "\(direction == .reverse ? "反 T" : "正 T") #\(sequence)"
            }
        }

        let trade: TradeDetails
        let allocations: [Allocation]
        let canChange: Bool
        let quantityLocked: Bool
        let sideLocked: Bool
        let openingBalance: Bool
        let positionBoundary: PositionBoundary?

        var id: String { trade.identity }
    }

    struct SettledBatch: Decodable, Identifiable {
        let id: String
        let sequence: Int
        let direction: TBatch.Direction
        let currency: String
        let settledAt: String
        let ledgerProfit: Double
        let finalProfit: Double
        let note: String?
        let trades: [TradeDetails]
    }

    struct Metrics: Decodable {
        let marketValue: Double?
        let cnyMarketValue: Double?
        let holdingCost: Double?
        let todayProfit: Double?
        let todayProfitPercent: Double?
        let totalProfit: Double?
        let profitPercent: Double?
        let cnyTodayProfit: Double?
        let cnyTotalProfit: Double?
        let cnyProfitPercent: Double?
    }
}

enum QuoteStatus: String, Decodable {
    case live, closed, stale, unknown

    var title: String {
        switch self {
        case .live: "实时"
        case .closed: "休市"
        case .stale: "已过期"
        case .unknown: "时间未知"
        }
    }
}
