import Foundation

struct TradeDraft: Encodable {
    enum Side: String, Codable, CaseIterable {
        case buy
        case sell
        var title: String { self == .buy ? "买入" : "卖出" }
    }

    enum Purpose: String, Codable, CaseIterable {
        case t
        case base
        var title: String { self == .t ? "做 T" : "底仓" }
    }

    let id: String
    let quoteId: String
    let accountId: String
    let side: Side
    let purpose: Purpose
    let batchId: String?
    let price: Double
    let quantity: Double
    let fees: Double
    let tradedAt: String
    let recordedAt: String
    let note: String
}

struct MobileTrade: Codable, Identifiable {
    let id: String
    let quoteId: String
    let accountId: String
    let side: TradeDraft.Side
    let purpose: TradeDraft.Purpose
    let batchId: String?
    let price: Double
    let quantity: Double
    let fees: Double
    let tradedAt: String
    let recordedAt: String
    let note: String
    let baseFingerprint: String
    let exchangeRate: Double?
    let exchangeRateDate: String?
}

struct StockSearchResult: Codable, Hashable, Identifiable, Sendable {
    let quoteId: String
    let code: String
    let name: String
    let marketLabel: String
    let market: String?
    let instrumentType: String

    var id: String { quoteId }
}

struct MobileWatchlistAdd: Codable {
    static let kind = "watchlist-add"

    let action: String
    let id: String
    let quoteId: String
    let recordedAt: String
    let stock: StockSearchResult

    init(_ stock: StockSearchResult) {
        self.action = Self.kind
        self.id = UUID().uuidString.lowercased()
        self.quoteId = stock.quoteId
        self.recordedAt = Date().ISO8601Format(.init(includingFractionalSeconds: true))
        self.stock = stock
    }
}

struct MobileWatchlistPriority: Codable {
    static let kind = "watchlist-priority"

    let action: String
    let id: String
    let quoteId: String
    let recordedAt: String
    let isPriority: Bool

    init(quoteId: String, isPriority: Bool) {
        self.action = Self.kind
        self.id = UUID().uuidString.lowercased()
        self.quoteId = quoteId
        self.recordedAt = Date().ISO8601Format(.init(includingFractionalSeconds: true))
        self.isPriority = isPriority
    }
}

struct MobileAlertEdit: Codable {
    static let kind = "alert-edit"

    struct Change: Codable {
        enum Kind: String, Codable { case condition, stopLoss, batch }

        struct StopLossSettings: Codable {
            let mode: AlertStopLossRule.Mode
            let percent: Double
        }

        let kind: Kind
        var beforeCondition: AlertCondition?
        var condition: AlertCondition?
        var beforeStopLoss: AlertStopLossRule?
        var stopLoss: StopLossSettings?
        var preparedStopLoss: AlertStopLossRule?
        var batchId: String?
        var beforeBatch: BatchAlertSettings?
        var batch: BatchAlertSettings?
    }

    let action: String
    let id: String
    let quoteId: String
    let recordedAt: String
    let change: Change

    init(quoteId: String, change: Change) {
        self.action = Self.kind
        self.id = UUID().uuidString.lowercased()
        self.quoteId = quoteId
        self.recordedAt = Date().ISO8601Format(.init(includingFractionalSeconds: true))
        self.change = change
    }
}

enum MobileLedgerChange: Codable, Identifiable {
    case alertEdit(MobileAlertEdit)
    case watchlistAdd(MobileWatchlistAdd)
    case watchlistPriority(MobileWatchlistPriority)
    case trade(MobileTrade)
    case action(MobileLedgerAction)

    var id: String {
        switch self {
        case .alertEdit(let edit): edit.id
        case .watchlistAdd(let add): add.id
        case .watchlistPriority(let priority): priority.id
        case .trade(let trade): trade.id
        case .action(let action): action.id
        }
    }

    private enum CodingKeys: String, CodingKey {
        case action
    }

    init(from decoder: Decoder) throws {
        let keys = try decoder.container(keyedBy: CodingKeys.self)
        switch try keys.decodeIfPresent(String.self, forKey: .action) {
        case MobileAlertEdit.kind:
            self = .alertEdit(try MobileAlertEdit(from: decoder))
        case MobileWatchlistAdd.kind:
            self = .watchlistAdd(try MobileWatchlistAdd(from: decoder))
        case MobileWatchlistPriority.kind:
            self = .watchlistPriority(try MobileWatchlistPriority(from: decoder))
        case nil:
            self = .trade(try MobileTrade(from: decoder))
        default:
            self = .action(try MobileLedgerAction(from: decoder))
        }
    }

    func encode(to encoder: Encoder) throws {
        switch self {
        case .alertEdit(let edit): try edit.encode(to: encoder)
        case .watchlistAdd(let add): try add.encode(to: encoder)
        case .watchlistPriority(let priority): try priority.encode(to: encoder)
        case .trade(let trade): try trade.encode(to: encoder)
        case .action(let action): try action.encode(to: encoder)
        }
    }
}

struct MobileLedgerAction: Codable {
    enum Kind: String, Codable {
        case edit, withdraw, settle
    }

    struct Changes: Codable {
        let side: TradeDraft.Side
        let price: Double
        let quantity: Double
        let fees: Double
        let tradedAt: String
        let note: String
    }

    let action: Kind
    let id: String
    let quoteId: String
    let recordedAt: String
    let accountId: String?
    let tradeId: String?
    let batchId: String?
    let note: String?
    let changes: Changes?
    let baseFingerprint: String?

    init(_ action: Kind, quoteId: String, trade: Portfolio.LedgerTrade? = nil,
         batchId: String? = nil, note: String? = nil, changes: Changes? = nil) {
        self.action = action
        self.id = UUID().uuidString.lowercased()
        self.quoteId = quoteId
        self.recordedAt = Date().ISO8601Format(.init(includingFractionalSeconds: true))
        self.accountId = trade?.trade.accountId
        self.tradeId = trade?.trade.id
        self.batchId = batchId
        self.note = note
        self.changes = changes
        self.baseFingerprint = nil
    }
}

struct MobileTradeJournal: Encodable {
    let version: Int
    let gistId: String
    let trades: [MobileLedgerChange]
    let watchlistAdds: [MobileWatchlistAdd]?
    let watchlistPriorities: [MobileWatchlistPriority]?
    let alertEdits: [MobileAlertEdit]?

    init(gistId: String, trades: [MobileLedgerChange]) {
        let additions = trades.compactMap { entry -> MobileWatchlistAdd? in
            if case .watchlistAdd(let add) = entry { return add }
            return nil
        }
        let priorities = trades.compactMap { entry -> MobileWatchlistPriority? in
            if case .watchlistPriority(let priority) = entry { return priority }
            return nil
        }
        let alertChanges = trades.compactMap { entry -> MobileAlertEdit? in
            if case .alertEdit(let edit) = entry { return edit }
            return nil
        }
        let tradeChanges = trades.filter {
            switch $0 {
            case .trade, .action: return true
            case .watchlistAdd, .watchlistPriority, .alertEdit: return false
            }
        }
        self.version = tradeChanges.contains {
            if case .action = $0 { return true }
            return false
        } ? 2 : 1
        self.gistId = gistId
        self.trades = tradeChanges
        self.watchlistAdds = additions.isEmpty ? nil : additions
        self.watchlistPriorities = priorities.isEmpty ? nil : priorities
        self.alertEdits = alertChanges.isEmpty ? nil : alertChanges
    }
}
