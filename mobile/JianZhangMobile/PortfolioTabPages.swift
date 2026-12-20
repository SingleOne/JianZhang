import SwiftUI

struct MarketOverviewView: View {
    let store: PortfolioStore
    let active: Bool

    private struct Refresh: Equatable {
        let active: Bool
        let interval: Double?
    }

    var body: some View {
        let settings = store.quoteRefreshSettings
        let refresh = Refresh(active: active, interval: settings.enabled ? settings.regularSeconds : nil)

        List {
            Section {
                NavigationLink(value: PortfolioView.Route.fullMarketOverview) {
                    Label("全市场概览", systemImage: "chart.bar.xaxis")
                }
            }
            Section("桌面研究") {
                ForEach(ResearchPage.allCases, id: \.self) { page in
                    NavigationLink(value: PortfolioView.Route.research(page)) {
                        Label(page.title, systemImage: page.icon)
                    }
                }
            }
            if let error = store.marketQuoteError {
                Section {
                    Text(error).font(.footnote).foregroundStyle(.secondary)
                    Button("重试指数行情") {
                        Task { await store.refreshMarketIndices(automatic: false) }
                    }
                }
            }
            if store.marketQuotesClosed && !store.marketIndices.isEmpty {
                Text("上次检查时，所选市场均已休市").font(.footnote).foregroundStyle(.secondary)
            }
            if let error = store.marketIndexSelectionError {
                Text(error).font(.footnote).foregroundStyle(.secondary)
            } else if store.marketIndexCatalog == nil {
                ProgressView("正在读取指数配置")
            } else if store.marketIndices.isEmpty {
                Text("未选择显示的指数").foregroundStyle(.secondary)
            }
            ForEach(MarketIndexCatalog.markets, id: \.id) { market in
                let indices = store.marketIndices.filter { $0.market == market.id }
                if !indices.isEmpty {
                    Section(market.title) {
                        ForEach(indices) { index in
                            indexRow(index)
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("市场")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable {
            await store.synchronizeLedger()
            await store.refreshMarketIndices(automatic: false)
        }
        .task(id: refresh) {
            guard refresh.active else { return }
            await store.loadMarketIndexCatalog()
            if let interval = refresh.interval {
                await store.runAutomaticMarketIndices(interval: interval)
            }
        }
    }

    private func indexRow(_ index: MarketQuoteTarget) -> some View {
        let quote = store.marketQuotes[index.id]
        let change = quote?.changePercent
        return HStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(index.name).font(.headline)
                if let quote {
                    Text(timestamp(quote.dataAt ?? quote.updatedAt))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 3) {
                Text(quote?.latest?.formatted(.number.precision(.fractionLength(2))) ?? "--")
                Text(percent(change)).foregroundStyle(direction(change))
            }
        }
    }
}

struct TradingOverviewView: View {
    let store: PortfolioStore
    let connectLedger: () -> Void

    var body: some View {
        List {
            if let portfolio = store.portfolio {
                let active = portfolio.stocks.filter { !$0.tBatches.isEmpty }
                let recorded = portfolio.stocks.filter { $0.tradeRecordCount > 0 || $0.hasBatchHistory }
                Section {
                    NavigationLink(value: PortfolioView.Route.portfolioLedger) {
                        Label("交易流水", systemImage: "list.bullet.rectangle")
                    }
                }
                Section("进行中的 T 批次") {
                    if active.isEmpty {
                        Text("暂无进行中的 T 批次").foregroundStyle(.secondary)
                    }
                    ForEach(active) { stock in
                        NavigationLink(value: PortfolioView.Route.tPosition(stock.id)) {
                            VStack(alignment: .leading, spacing: 5) {
                                stockName(stock)
                                ForEach(stock.tBatches) { batch in
                                    batchRow(batch)
                                }
                            }
                            .padding(.vertical, 3)
                        }
                    }
                }
                if !recorded.isEmpty {
                    Section("成交与批次历史") {
                        ForEach(recorded) { stock in
                            NavigationLink(value: PortfolioView.Route.tPosition(stock.id)) {
                                HStack {
                                    stockName(stock)
                                    Spacer(minLength: 8)
                                    Text(stock.tradeRecordCount.formatted() + " 笔成交")
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                        .fixedSize()
                                }
                            }
                        }
                    }
                }
            } else {
                PortfolioLedgerPrompt(store: store, connect: connectLedger)
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("交易")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refreshManually(syncLedger: true) }
    }

    private func stockName(_ stock: Portfolio.Stock) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(stock.name).font(.headline)
            Text(stock.code).font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func batchRow(_ batch: Portfolio.TBatch) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                batchQuantity(batch).fixedSize()
                Spacer(minLength: 0)
                batchProfit(batch).fixedSize()
            }
            VStack(alignment: .leading, spacing: 3) {
                batchQuantity(batch)
                batchProfit(batch)
            }
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }

    private func batchQuantity(_ batch: Portfolio.TBatch) -> some View {
        let side = batch.direction == .reverse ? "待回补" : "待卖出"
        let remaining = "\(side) \(batch.remainingQuantity.formatted()) 股"
        return Text(batch.title + " · " + (batch.canSettle ? "待结算" : remaining))
            .foregroundStyle(.secondary)
    }

    private func batchProfit(_ batch: Portfolio.TBatch) -> some View {
        let profit = batch.canSettle ? batch.settlementProfit : batch.floatingProfit
        let label = batch.canSettle ? "结算收益" : "浮动收益"
        return Text(label + " " + amount(profit, currency: batch.currency))
            .foregroundStyle(direction(profit))
    }
}
