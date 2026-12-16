import SwiftUI

struct StockLedgerView: View {
    enum Page {
        case trades, history
        case batch(id: String, title: String)

        var title: String {
            switch self {
            case .trades: "成交明细"
            case .batch(_, let title): "\(title) · 批次成交"
            case .history: "T 批次历史"
            }
        }
    }

    let stock: Portfolio.Stock
    let store: PortfolioStore
    let page: Page
    @State private var ledger: Portfolio.StockLedger?
    @State private var failure: String?
    @State private var retry = 0

    var body: some View {
        List {
            if let ledger {
                switch page {
                case .trades:
                    if ledger.trades.isEmpty {
                        Text("暂无成交记录").foregroundStyle(.secondary)
                    }
                    ForEach(ledger.trades) { entry in
                        NavigationLink {
                            LedgerTradeView(stock: stock, original: entry, store: store)
                        } label: {
                            TradeRow(trade: entry.trade, boundary: entry.positionBoundary)
                        }
                    }
                case .batch(let id, _):
                    batchTrades(ledger, id: id)
                case .history:
                    if ledger.history.isEmpty {
                        Text("暂无已结算批次").foregroundStyle(.secondary)
                    }
                    ForEach(ledger.history) { batch in
                        NavigationLink {
                            SettledBatchView(batch: batch)
                        } label: {
                            LabeledContent {
                                Text(amount(batch.finalProfit, currency: batch.currency))
                                    .foregroundStyle(direction(batch.finalProfit))
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(batch.title)
                                    Text(timestamp(batch.settledAt))
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            } else if failure == nil {
                ProgressView().accessibilityLabel("正在读取账本")
            }
            if let failure {
                Text(failure).foregroundStyle(.secondary)
                Button("重试") { retry += 1 }
            }
        }
        .monospacedDigit()
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: LoadID(revision: store.ledgerRevision, retry: retry)) {
            await load()
        }
    }

    @ViewBuilder
    private func batchTrades(_ ledger: Portfolio.StockLedger, id: String) -> some View {
        let trades = ledger.activeBatchTrades[id] ?? []
        if trades.isEmpty {
            Text("暂无关联成交").foregroundStyle(.secondary)
        } else {
            let originals = Dictionary(uniqueKeysWithValues: ledger.trades.map { ($0.id, $0) })
            ForEach(trades, id: \.identity) { trade in
                if let entry = originals[trade.identity] {
                    NavigationLink {
                        LedgerTradeView(stock: stock, original: entry, store: store)
                    } label: {
                        BatchTradeRow(trade: trade, boundary: entry.positionBoundary)
                    }
                } else {
                    BatchTradeRow(trade: trade)
                }
            }
        }
    }

    private struct LoadID: Equatable {
        let revision: UUID
        let retry: Int
    }

    private func load() async {
        do {
            let result = try await store.stockLedger(stock.id)
            try Task.checkCancellation()
            ledger = result
            failure = nil
        } catch {
            if !Task.isCancelled { failure = error.localizedDescription }
        }
    }
}

private struct TradeRow: View {
    let trade: Portfolio.TradeDetails
    var boundary: Portfolio.LedgerTrade.PositionBoundary? = nil

    var body: some View {
        LabeledContent {
            VStack(alignment: .trailing, spacing: 4) {
                Text(quotePrice(trade.price, currency: trade.currency))
                Text("\(trade.quantity.formatted()) 股")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(trade.side.title) · \(trade.accountName)")
                    if let boundary {
                        Text(boundary.title)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(boundary == .opening ? Color.blue : Color.secondary)
                            .fixedSize()
                    }
                }
                Text(trade.marketTime)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

private struct BatchTradeRow: View {
    let trade: Portfolio.TradeDetails
    var boundary: Portfolio.LedgerTrade.PositionBoundary?

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            TradeRow(trade: trade, boundary: boundary)
            Text("分摊费用 \(amount(trade.fees, currency: trade.currency))")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }
}

private struct LedgerTradeView: View {
    @Environment(\.dismiss) private var dismiss
    let stock: Portfolio.Stock
    let original: Portfolio.LedgerTrade
    let store: PortfolioStore
    @State private var current: Portfolio.LedgerTrade?
    @State private var unavailable = false
    @State private var editing: Portfolio.LedgerTrade?
    @State private var confirming = false
    @State private var withdrawing = false
    @State private var failure: String?

    var body: some View {
        let entry = current ?? original
        List {
            if unavailable {
                Text("这笔成交已移除").foregroundStyle(.secondary)
            } else {
                tradeSections(entry)
            }
            if let failure { Text(failure).foregroundStyle(.secondary) }
        }
        .monospacedDigit()
        .navigationTitle("成交详情")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: store.ledgerRevision) {
            await reload()
        }
        .sheet(item: $editing) { entry in
            TradeEntryView(stock: stock, store: store, editing: entry)
        }
        .confirmationDialog("撤回这笔成交？", isPresented: $confirming, titleVisibility: .visible) {
            Button("确认撤回", role: .destructive) { withdraw(entry) }
        } message: {
            Text("撤回会重新计算持仓和关联的 T 批次。")
        }
    }

    @ViewBuilder
    private func tradeSections(_ entry: Portfolio.LedgerTrade) -> some View {
        let trade = entry.trade
        Section {
            LabeledContent("账户", value: trade.accountName)
            LabeledContent("方向", value: trade.side.title)
            if let boundary = entry.positionBoundary {
                LabeledContent("仓位标识", value: boundary.title)
            }
            LabeledContent("成交时间", value: trade.marketTime)
            LabeledContent("成交价", value: quotePrice(trade.price, currency: trade.currency))
            LabeledContent("数量", value: "\(trade.quantity.formatted()) 股")
            LabeledContent("费用", value: amount(trade.fees, currency: trade.currency))
            if !trade.note.isEmpty { LabeledContent("备注", value: trade.note) }
        }
        Section("用途") {
            if entry.openingBalance {
                Text("初始建仓")
            } else {
                ForEach(entry.allocations.indices, id: \.self) { index in
                    let allocation = entry.allocations[index]
                    LabeledContent(allocation.title, value: "\(allocation.quantity.formatted()) 股")
                }
            }
        }
        if entry.canChange {
            Section {
                Button("修改成交") { editing = entry }
                Button("撤回成交", role: .destructive) { confirming = true }
            }
            .disabled(withdrawing)
        }
    }

    private func reload() async {
        do {
            let ledger = try await store.stockLedger(stock.id)
            try Task.checkCancellation()
            current = ledger.trades.first { $0.id == original.id }
            unavailable = current == nil
        } catch {
            if !Task.isCancelled { failure = error.localizedDescription }
        }
    }

    private func withdraw(_ entry: Portfolio.LedgerTrade) {
        withdrawing = true
        failure = nil
        Task {
            defer { withdrawing = false }
            do {
                try await store.record(MobileLedgerAction(.withdraw, quoteId: stock.id, trade: entry))
                dismiss()
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

struct BatchSettlementView: View {
    @Environment(\.dismiss) private var dismiss
    let stock: Portfolio.Stock
    let batch: Portfolio.TBatch
    let store: PortfolioStore
    @State private var note = ""
    @State private var saving = false
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("批次", value: "\(batch.direction == .reverse ? "反 T" : "正 T") #\(batch.sequence)")
                    LabeledContent("结算收益") {
                        Text(amount(batch.settlementProfit, currency: batch.currency))
                            .foregroundStyle(direction(batch.settlementProfit))
                    }
                    TextField("结算备注（选填）", text: $note)
                }
                if let failure { Text(failure).foregroundStyle(.secondary) }
            }
            .monospacedDigit()
            .navigationTitle("批次结算")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }.disabled(saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "结算中…" : "确认结算") { settle() }.disabled(saving)
                }
            }
            .interactiveDismissDisabled(saving)
        }
    }

    private func settle() {
        saving = true
        failure = nil
        Task {
            defer { saving = false }
            do {
                try await store.record(MobileLedgerAction(.settle, quoteId: stock.id, batchId: batch.id, note: note))
                dismiss()
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

private struct SettledBatchView: View {
    let batch: Portfolio.SettledBatch

    var body: some View {
        List {
            Section("结算") {
                LabeledContent("时间", value: timestamp(batch.settledAt))
                LabeledContent("结算收益") {
                    Text(amount(batch.finalProfit, currency: batch.currency))
                        .foregroundStyle(direction(batch.finalProfit))
                }
                if batch.ledgerProfit != batch.finalProfit {
                    LabeledContent("成交收益", value: amount(batch.ledgerProfit, currency: batch.currency))
                }
                if let note = batch.note, !note.isEmpty {
                    LabeledContent("备注", value: note)
                }
            }
            Section("批次成交") {
                if batch.trades.isEmpty {
                    Text("暂无关联成交").foregroundStyle(.secondary)
                }
                ForEach(batch.trades, id: \.identity) { trade in
                    BatchTradeRow(trade: trade)
                }
            }
        }
        .monospacedDigit()
        .navigationTitle(batch.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

private extension Portfolio.TradeDetails {
    var marketTime: String { tradedAt.replacingOccurrences(of: "T", with: " ") }
}

private extension Portfolio.SettledBatch {
    var title: String { "\(direction == .reverse ? "反 T" : "正 T") #\(sequence)" }
}
