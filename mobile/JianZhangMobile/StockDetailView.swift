import SwiftUI

struct StockDetailView: View {
    enum Page {
        case overview, tPosition
    }

    let stock: Portfolio.Stock
    let store: PortfolioStore
    var page = Page.overview
    var showsLedger = true
    @State private var recording = false
    @State private var quoteExpanded = false
    @State private var settling: Portfolio.TBatch?

    var body: some View {
        List {
            if page == .overview {
                overviewSections
            }

            if showsLedger {
                Section {
                    NavigationLink("成交明细") {
                        StockLedgerView(stock: stock, store: store, page: .trades)
                    }
                    if page == .tPosition {
                        NavigationLink("T 批次历史") {
                            StockLedgerView(stock: stock, store: store, page: .history)
                        }
                    }
                }
            }

            if page == .tPosition {
                tPositionSections
            }
        }
        .monospacedDigit()
        .navigationTitle(page == .overview ? stock.name : "\(stock.name) · T 仓管理")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if page == .tPosition && !stock.tradeAccounts.isEmpty {
                Button("记录成交", systemImage: "plus") { recording = true }
            }
        }
        .sheet(isPresented: $recording) {
            TradeEntryView(stock: stock, store: store)
        }
        .sheet(item: $settling) { batch in
            BatchSettlementView(stock: stock, batch: batch, store: store)
        }
    }

    @ViewBuilder
    private var overviewSections: some View {
        Section("行情") {
            DisclosureGroup(isExpanded: $quoteExpanded) {
                if let quote = stock.quote {
                    QuoteDetails(quote: quote)
                    LabeledContent("来源", value: quote.source.title)
                    LabeledContent("报价时间", value: timestamp(quote.dataAt))
                } else {
                    Text("暂无行情").foregroundStyle(.secondary)
                }
            } label: {
                QuoteSummary(quote: stock.quote)
            }
        }

        if let position = stock.position {
            Section("持仓") {
                HoldingSummary(position: position, metrics: stock.metrics)
            }
        }

        Section {
            StockChartsView(stock: stock, store: store, paused: recording)
        }

        Section("研究") {
            if stock.market == "CN" {
                NavigationLink("资金流向") {
                    StockFundsFlowView(stock: stock, store: store)
                }
            }
            NavigationLink("财报摘要") {
                SyncedCompanyReportsView(stock: stock, store: store)
            }
            NavigationLink("公司行动") {
                SyncedCorporateActionsView(stock: stock, store: store)
            }
        }
    }

    @ViewBuilder
    private var tPositionSections: some View {
        if stock.tBatches.isEmpty {
            Section("做 T") {
                Text("暂无进行中的 T 批次")
                    .foregroundStyle(.secondary)
            }
        }
        ForEach(stock.tBatches) { batch in
            Section(batch.title) {
                if !batch.accountNames.isEmpty {
                    LabeledContent("成交账户", value: batch.accountNames.joined(separator: "、"))
                }
                if batch.remainingQuantity > 0 {
                    LabeledContent(batch.direction == .reverse ? "待回补" : "待卖出",
                                   value: batch.remainingQuantity.formatted())
                    let priceLabel = batch.direction == .reverse ? "平均卖出净价" : "T 仓均价"
                    LabeledContent(priceLabel, value: quotePrice(batch.averageCost, currency: batch.currency))
                    profit("浮动收益", batch.floatingProfit, currency: batch.currency)
                }
                profit("批次已实现收益", batch.realizedProfit, currency: batch.currency)
                if batch.canSettle {
                    Button("结算批次") { settling = batch }
                }
                if batch.remainingQuantity > 0 {
                    TPlanDetails(title: "买入五档", side: -1, levels: batch.buyLevels, currency: batch.currency)
                    TPlanDetails(title: "卖出五档", side: 1, levels: batch.sellLevels, currency: batch.currency)
                }
            }
        }
    }

    private func profit(_ title: String, _ value: Double?, currency: String) -> some View {
        LabeledContent(title) {
            Text(amount(value, currency: currency))
                .foregroundStyle(direction(value))
        }
    }
}

struct HoldingSummary: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let position: Portfolio.Stock.Position
    let metrics: Portfolio.Metrics?

    var body: some View {
        let columns = Array(repeating: GridItem(.flexible(), alignment: .leading),
                            count: typeSize.isAccessibilitySize ? 1 : 2)
        let holdingCost = metrics?.holdingCost

        LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
            metric("持仓数量", position.quantity.formatted() + " 股")
            metric(holdingCost == nil ? "账本成本价" : "持仓成本价",
                   quotePrice(holdingCost ?? position.cost, currency: position.currency))
            profit("今日收益", native: metrics?.todayProfit, cny: metrics?.cnyTodayProfit)
            profit("持仓收益", native: metrics?.totalProfit, cny: metrics?.cnyTotalProfit)
        }
        .padding(.vertical, 4)
    }

    private func profit(_ label: String, native: Double?, cny: Double?) -> some View {
        let value = cny ?? native
        return metric(label, amount(value, currency: cny == nil ? position.currency : "CNY"),
                      tint: direction(value))
    }

    private func metric(_ label: String, _ value: String, tint: Color = .primary) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.footnote)
                .foregroundStyle(.secondary)
            Text(value)
                .font(.callout.weight(.medium))
                .foregroundStyle(tint)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct QuoteSummary: View {
    let quote: MarketQuote?

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                price
                move
            }
            .fixedSize(horizontal: true, vertical: false)
            VStack(alignment: .leading, spacing: 3) {
                price
                move
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var price: some View {
        let value = quotePrice(quote?.latest, currency: quote?.currency)
        return Text(value)
            .font(.title2.weight(.semibold))
            .accessibilityLabel("现价 " + value)
    }

    private var move: some View {
        let change = quote?.priceChange
        let value = quotePrice(change, currency: quote?.currency)
        let difference = (change ?? 0) > 0 ? "+" + value : value
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(difference).accessibilityLabel("涨跌额 " + difference)
            Text(percent(quote?.changePercent)).accessibilityLabel("涨跌幅 " + percent(quote?.changePercent))
        }
        .font(.callout)
        .foregroundStyle(direction(quote?.changePercent ?? change))
    }
}

private struct QuoteDetails: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let quote: MarketQuote

    private var turnoverCurrency: String {
        switch quote.currency {
        case "HKD": "港元"
        case "USD": "美元"
        default: "元"
        }
    }

    var body: some View {
        let columns = Array(repeating: GridItem(.flexible(), alignment: .leading),
                            count: typeSize.isAccessibilitySize ? 1 : 2)
        LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
            metric("今开", price(quote.open))
            metric("昨收", price(quote.previousClose))
            metric("最高", price(quote.high))
            metric("最低", price(quote.low))
            metric("均价", price(quote.averagePrice))
            metric("换手率", quote.turnoverRate.map { ($0 / 100).formatted(.percent.precision(.fractionLength(2))) } ?? "--")
            metric("成交量", compact(quote.volume, unit: quote.volumeUnit == "lot" ? "手" : "股"))
            metric("成交额", compact(quote.amount, unit: turnoverCurrency))
        }
        .padding(.vertical, 4)
    }

    private func metric(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.footnote)
                .foregroundStyle(.secondary)
            Text(value).font(.callout)
        }
        .accessibilityElement(children: .combine)
    }

    private func price(_ value: Double?) -> String {
        quotePrice(value, currency: quote.currency)
    }

    private func compact(_ value: Double?, unit: String) -> String {
        guard let value else { return "--" }
        let format = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...2))
        if value >= 100_000_000 {
            return (value / 100_000_000).formatted(format) + " 亿" + unit
        }
        if value >= 10_000 {
            return (value / 10_000).formatted(format) + " 万" + unit
        }
        return value.formatted(format) + " " + unit
    }
}

private struct TPlanDetails: View {
    let title: String
    let side: Double
    let levels: [Portfolio.TBatch.Level]
    let currency: String

    var body: some View {
        DisclosureGroup(title) {
            ForEach(levels) { level in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("第 \(level.id) 档  \(percent(side * level.targetPercent))")
                        Spacer(minLength: 8)
                        Text(quotePrice(level.targetPrice, currency: currency))
                    }
                    HStack(alignment: .firstTextBaseline) {
                        Text("预计收益 \(amount(level.expectedProfit, currency: currency))")
                            .foregroundStyle(level.expectedProfit == nil ? .secondary : direction(level.expectedProfit))
                        Spacer(minLength: 8)
                        Text("\(level.quantity.formatted()) 股")
                            .foregroundStyle(.secondary)
                    }
                    .font(.footnote)
                }
            }
        }
    }
}
