import SwiftUI

struct PortfolioLedgerOverviewView: View {
    let store: PortfolioStore
    @State private var rows: [PortfolioLedgerRow]?
    @State private var failure: String?
    @State private var retry = 0
    @State private var stockFilter: String?
    @State private var accountFilter: String?
    @State private var limit = 50

    private struct Request: Equatable {
        let ledger: UUID
        let retry: Int
    }

    var body: some View {
        List {
            if let rows {
                if rows.isEmpty {
                    ContentUnavailableView("暂无交易流水", systemImage: "list.bullet.rectangle")
                } else {
                    let stocks = stockFilterOptions(rows)
                    let accounts = filterOptions(rows, id: \.accountId, name: \.accountName)
                    let filtered = rows.filter {
                        (stockFilter == nil || $0.quoteId == stockFilter) &&
                        (accountFilter == nil || $0.accountId == accountFilter)
                    }
                    Section {
                        Picker("股票", selection: $stockFilter) {
                            Text("全部股票").tag(String?.none)
                            ForEach(stocks, id: \.id) { item in
                                Text(item.name).tag(Optional(item.id))
                            }
                        }
                        Picker("账户", selection: $accountFilter) {
                            Text("全部账户").tag(String?.none)
                            ForEach(accounts, id: \.id) { item in
                                Text(item.name).tag(Optional(item.id))
                            }
                        }
                    }
                    Section {
                        if filtered.isEmpty { Text("没有符合筛选的流水").foregroundStyle(.secondary) }
                        ForEach(filtered.prefix(limit)) { entry in
                            NavigationLink {
                                PortfolioLedgerEntryDetails(entry: entry, store: store)
                            } label: {
                                ledgerRow(entry)
                            }
                        }
                        if filtered.count > limit {
                            Button("显示更多") { limit += 50 }
                        }
                    }
                }
            } else if failure == nil {
                ProgressView("正在读取交易流水")
            }
            if let failure {
                Text(failure).font(.footnote).foregroundStyle(.secondary)
                Button("重试") { retry += 1 }
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("交易流水")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: stockFilter) { _, _ in limit = 50 }
        .onChange(of: accountFilter) { _, _ in limit = 50 }
        .task(id: Request(ledger: store.ledgerRevision, retry: retry)) { await load() }
    }

    private func stockFilterOptions(_ rows: [PortfolioLedgerRow]) -> [(id: String, name: String)] {
        // The kernel returns rows newest first, using the actual instant across markets.
        var seen: Set<String> = []
        return (rows.filter { $0.isTrade == true } + rows).compactMap { row in
            guard seen.insert(row.quoteId).inserted else { return nil }
            return (id: row.quoteId, name: row.stockIdentity)
        }
    }

    private func filterOptions(
        _ rows: [PortfolioLedgerRow], id: KeyPath<PortfolioLedgerRow, String>,
        name: KeyPath<PortfolioLedgerRow, String>
    ) -> [(id: String, name: String)] {
        let names = Dictionary(rows.map { ($0[keyPath: id], $0[keyPath: name]) }, uniquingKeysWith: { first, _ in first })
        return names.sorted { $0.value.localizedStandardCompare($1.value) == .orderedAscending }
            .map { (id: $0.key, name: $0.value) }
    }

    private func ledgerRow(_ entry: PortfolioLedgerRow) -> some View {
        LabeledContent {
            if let cash = entry.cash {
                Text(amount(cash, currency: entry.currency)).foregroundStyle(direction(cash))
            } else if let quantity = entry.quantity {
                VStack(alignment: .trailing, spacing: 3) {
                    if let price = entry.price { Text(quotePrice(price, currency: entry.currency)) }
                    Text(quantity.formatted() + " 股")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            } else if let after = entry.after {
                Text(after.formatted() + " 股")
            }
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.stockName + " · " + entry.title)
                    .font(.subheadline.weight(.medium))
                Text([entry.displayTime, entry.accountName, entry.boundary?.title].compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func load() async {
        do {
            let loaded = try await store.portfolioLedgerEntries()
            try Task.checkCancellation()
            rows = loaded
            if let stockFilter, !loaded.contains(where: { $0.quoteId == stockFilter }) { self.stockFilter = nil }
            if let accountFilter, !loaded.contains(where: { $0.accountId == accountFilter }) { self.accountFilter = nil }
            failure = nil
        } catch {
            if !Task.isCancelled { failure = error.localizedDescription }
        }
    }
}

private struct PortfolioLedgerEntryDetails: View {
    let entry: PortfolioLedgerRow
    let store: PortfolioStore

    var body: some View {
        List {
            Section {
                LabeledContent("股票", value: entry.stockIdentity + " · " + entry.market)
                LabeledContent("账户", value: entry.accountName)
                LabeledContent("市场时间", value: entry.displayTime)
                LabeledContent("类型", value: entry.title)
                if let boundary = entry.boundary { LabeledContent("仓位标识", value: boundary.title) }
                if let purpose = entry.purpose, !purpose.isEmpty { LabeledContent("用途", value: purpose) }
            }
            Section {
                if let price = entry.price { LabeledContent("价格", value: quotePrice(price, currency: entry.currency)) }
                if let quantity = entry.quantity { LabeledContent("股数", value: quantity.formatted()) }
                if let fees = entry.fees { LabeledContent("费用", value: amount(fees, currency: entry.currency)) }
                if let cash = entry.cash { LabeledContent("现金金额", value: amount(cash, currency: entry.currency)) }
                if let before = entry.before { LabeledContent("变动前股数", value: before.formatted()) }
                if let after = entry.after { LabeledContent("变动后股数", value: after.formatted()) }
                if let note = entry.note, !note.isEmpty { LabeledContent("备注", value: note) }
            }
            if entry.purpose != nil, let stock = store.portfolio?.stocks.first(where: { $0.id == entry.quoteId }) {
                NavigationLink("个股成交明细") {
                    StockLedgerView(stock: stock, store: store, page: .trades)
                }
            }
        }
        .navigationTitle("流水详情")
        .navigationBarTitleDisplayMode(.inline)
    }
}
