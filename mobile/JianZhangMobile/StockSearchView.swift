import SwiftUI

struct StockSearchView: View {
    @State private var query = ""
    @State private var searchPresented = false
    @State private var state = SearchState.idle
    @State private var retry = 0
    @State private var adding: String?
    @State private var addError: String?

    let store: PortfolioStore
    let active: Bool
    let onAdded: () -> Void
    let connectLedger: () -> Void
    let verify: () -> Void

    private enum SearchState {
        case idle
        case searching
        case results([StockSearchResult])
        case failed(String)
    }

    private struct SearchRequest: Equatable {
        let query: String
        let retry: Int
        let verificationRevision: Int
        let active: Bool
    }

    var body: some View {
        let request = SearchRequest(query: query.trimmingCharacters(in: .whitespacesAndNewlines),
                                    retry: retry, verificationRevision: store.eastmoney.recoveryRevision,
                                    active: active)
        let existing = Set(store.portfolio?.stocks.map(\.id) ?? [])

        List {
            if store.ledgerStatus == .unconfigured {
                Button("连接 Gist 同步账本后，可添加自选股票", action: connectLedger)
            } else if case .failed = store.ledgerStatus {
                Button("账本读取失败，查看同步设置", action: connectLedger)
            }
            if store.eastmoney.challengeID != nil {
                Button("完成东方财富安全验证", systemImage: "hand.raised", action: verify)
            }
            if let addError {
                Text(addError).font(.footnote).foregroundStyle(.secondary)
            }
            switch state {
            case .idle:
                ContentUnavailableView("输入股票代码或名称", systemImage: "magnifyingglass")
            case .searching:
                ProgressView("正在搜索")
            case .results(let stocks):
                if stocks.isEmpty {
                    ContentUnavailableView.search(text: request.query)
                } else {
                    ForEach(stocks) { stock in
                        resultRow(stock, exists: existing.contains(stock.id))
                    }
                }
            case .failed(let message):
                Text(message).foregroundStyle(.secondary)
                Button("重试搜索") { retry += 1 }
            }
        }
        .navigationTitle("搜索")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, isPresented: $searchPresented,
                    placement: .navigationBarDrawer(displayMode: .always), prompt: "股票代码或名称")
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .onChange(of: active, initial: true) { _, selected in
            if !selected || query.isEmpty { searchPresented = selected }
        }
        .task(id: request) {
            guard request.active else { return }
            await search(request.query)
        }
    }

    private func resultRow(_ stock: StockSearchResult, exists: Bool) -> some View {
        HStack {
            let route = exists ? PortfolioView.Route.detail(stock.id) : .preview(stock)
            NavigationLink(value: route) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(stock.name).font(.headline)
                    Text("\(stock.code) · \(stock.marketLabel)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            if exists {
                Text("已添加").font(.footnote).foregroundStyle(.secondary)
            } else if adding == stock.id {
                ProgressView().accessibilityLabel("正在添加")
            } else {
                Button("添加") { add(stock) }
                    .buttonStyle(.bordered)
                    .disabled(adding != nil || store.portfolio == nil)
                    .accessibilityLabel("添加 \(stock.name)")
            }
        }
        .padding(.vertical, 3)
    }

    private func search(_ query: String) async {
        guard !query.isEmpty else {
            state = .idle
            return
        }
        state = .searching
        do {
            try await Task.sleep(for: .milliseconds(250))
            let stocks = try await store.searchStocks(query)
            try Task.checkCancellation()
            state = .results(stocks)
        } catch {
            guard !Task.isCancelled else { return }
            state = .failed(error.localizedDescription)
        }
    }

    private func add(_ stock: StockSearchResult) {
        adding = stock.id
        addError = nil
        Task {
            defer { adding = nil }
            do {
                try await store.addWatchlistStock(stock)
                onAdded()
            } catch {
                addError = error.localizedDescription
            }
        }
    }
}

struct StockSearchPreview: View {
    let store: PortfolioStore
    let result: StockSearchResult
    @State private var quote: MarketQuote?
    @State private var error: String?
    @State private var retry = 0

    private struct Request: Equatable {
        let retry: Int
        let verificationRevision: Int
    }

    var body: some View {
        StockDetailView(stock: .init(
            quoteId: result.quoteId, name: result.name, code: result.code, market: result.market,
            hasPosition: false, position: nil, isPriority: false, quote: quote, quoteStatus: .unknown,
            metrics: nil, tradeRecordCount: 0, hasBatchHistory: false, closedProfit: nil,
            tradeAccounts: [], tBatches: []
        ), store: store, showsLedger: false)
        .safeAreaInset(edge: .bottom) {
            if let error {
                HStack {
                    Text(error).foregroundStyle(.secondary)
                    Spacer()
                    Button("重试") { retry += 1 }
                }
                .font(.footnote)
                .padding(12)
                .background(.regularMaterial)
            }
        }
        .task(id: Request(retry: retry, verificationRevision: store.eastmoney.recoveryRevision)) {
            do {
                let received = try await store.searchPreviewQuote(result)
                try Task.checkCancellation()
                quote = received
                error = nil
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }
}
