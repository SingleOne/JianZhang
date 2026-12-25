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
        let tint = page == .overview ? stock.holdingProfit?.tint : nil

        List {
            if page == .overview {
                overviewSections
            } else {
                if showsLedger {
                    Section {
                        tradeHistory
                        NavigationLink("T 批次历史") {
                            StockLedgerView(stock: stock, store: store, page: .history)
                        }
                    }
                }
                tPositionSections
            }
        }
        .scrollContentBackground(tint == nil ? .automatic : .hidden)
        .background {
            if let tint {
                HoldingDetailBackground(tint: tint)
            }
        }
        .monospacedDigit()
        .navigationTitle(page == .overview ? stock.name : "\(stock.name) · T 仓管理")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(tint == nil ? .automatic : .hidden, for: .navigationBar)
        .toolbar {
            if page == .overview && showsLedger {
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink(value: PortfolioView.Route.alerts(stock.id)) {
                        Image(systemName: "bell")
                    }
                    .accessibilityLabel("个股提醒与通知")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink(value: PortfolioView.Route.tPosition(stock.id)) {
                        Image(systemName: "t.circle")
                    }
                    .accessibilityLabel("T 仓管理")
                }
            }
            if page == .tPosition && showsLedger && !stock.tradeAccounts.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("记录成交", systemImage: "plus") { recording = true }
                }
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

        if let position = stock.position, let profit = stock.holdingProfit {
            HoldingSummary(position: position, metrics: stock.metrics, holdingProfit: profit, isDetail: true)
        }

        Section {
            StockChartsView(stock: stock, store: store, paused: recording)
        }

        if showsLedger {
            Section {
                if !stock.tradeAccounts.isEmpty {
                    Button("记录成交", systemImage: "plus") { recording = true }
                        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
                }
                tradeHistory
                    .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            }
        }

        notificationSection

        StockResearchHighlights(research: store.research, quoteId: stock.id)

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

    private var tradeHistory: some View {
        NavigationLink("成交明细") {
            StockLedgerView(stock: stock, store: store, page: .trades)
        }
    }

    @ViewBuilder
    private var notificationSection: some View {
        let unread = store.activeUnreadAlerts(for: stock.id)
        if !unread.isEmpty {
            Section("未读通知") {
                ForEach(unread) { event in
                    MarketAlertEventRow(event: event)
                        .accessibilityValue("未读")
                }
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
                NavigationLink {
                    StockLedgerView(stock: stock, store: store, page: .batch(id: batch.id, title: batch.title))
                } label: {
                    LabeledContent("本批次成交", value: "\(batch.tradeCount) 笔")
                }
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

private struct HoldingDetailBackground: View {
    @Environment(\.colorScheme) private var colorScheme
    let tint: Color

    var body: some View {
        let isDark = colorScheme == .dark
        ZStack {
            Color(uiColor: .systemGroupedBackground)
            LinearGradient(
                colors: [tint.opacity(isDark ? 0.12 : 0.08), tint.opacity(isDark ? 0.04 : 0.02)],
                startPoint: .top,
                endPoint: .bottom
            )
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

struct HoldingSummary: View {
    @Environment(\.colorScheme) private var colorScheme
    let position: Portfolio.Stock.Position
    let metrics: Portfolio.Metrics?
    let holdingProfit: HoldingProfit
    var isDetail = false

    private var quantity: String { position.quantity.formatted() + " 股" }

    private var cost: StockNumber {
        .price(metrics?.holdingCost ?? position.cost, currency: position.currency)
    }

    private var marketValue: StockNumber {
        if let cnyValue = metrics?.cnyMarketValue {
            return .money(cnyValue, currency: "CNY")
        }
        return .money(metrics?.marketValue, currency: position.currency)
    }

    var body: some View {
        if isDetail {
            Section("持仓") {
                detailRows
                    .listRowBackground(
                        Color(uiColor: .secondarySystemGroupedBackground)
                            .overlay(holdingProfit.tint?.opacity(colorScheme == .dark ? 0.10 : 0.06) ?? .clear)
                    )
            }
        } else {
            summaryGrid
        }
    }

    private var detailRows: some View {
        ViewThatFits(in: .horizontal) {
            figures(valueFont: .title2, font: .callout)
            figures(valueFont: .body, font: .subheadline)
            figures(valueFont: .footnote, font: .footnote)
            ScrollView(.horizontal) {
                figures(valueFont: .footnote, font: .footnote)
            }
        }
        .lineLimit(1)
    }

    private func figures(valueFont: Font, font: Font) -> some View {
        let value = marketValue.text
        let rate = percent(holdingProfit.rate)
        let days = position.holdingDays.map { $0.formatted() + " 天" } ?? "--"
        return Grid(horizontalSpacing: 2, verticalSpacing: 6) {
            GridRow(alignment: .firstTextBaseline) {
                Text(value)
                    .font(valueFont.weight(.semibold))
                    .gridColumnAlignment(.leading)
                    .accessibilityLabel("市值 " + value)
                Spacer(minLength: 0)
                Text(holdingProfit.text)
                    .fontWeight(.bold)
                    .foregroundStyle(holdingProfit.tint ?? .primary)
                    .accessibilityLabel("持仓收益 " + holdingProfit.text)
                Spacer(minLength: 0)
                Text(rate)
                    .foregroundStyle(direction(holdingProfit.rate))
                    .gridColumnAlignment(.trailing)
                    .accessibilityLabel("持仓收益率 " + rate)
            }
            GridRow(alignment: .firstTextBaseline) {
                Text(cost.text).accessibilityLabel("成本价 " + cost.text)
                Spacer(minLength: 0)
                Text(quantity).accessibilityLabel("持仓数量 " + quantity)
                Spacer(minLength: 0)
                Text(days).accessibilityLabel("持仓天数 " + days)
            }
            .foregroundStyle(.secondary)
        }
        .font(font)
        .accessibilityElement(children: .combine)
    }

    private var summaryGrid: some View {
        VStack(spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                metric("数量") { Text(quantity) }
                Spacer(minLength: 8)
                metric(metrics?.holdingCost == nil ? "账本成本价" : "成本价") {
                    AnimatedStockNumber(number: cost, alignment: .trailing)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                metric("市值") { AnimatedStockNumber(number: marketValue) }
                Spacer(minLength: 8)
                metric("时间") { Text(position.holdingDays.map { $0.formatted() + " 天" } ?? "--") }
            }
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                metric("收益") {
                    AnimatedStockNumber(number: .money(holdingProfit.value, currency: holdingProfit.currency))
                        .foregroundStyle(holdingProfit.tint ?? .primary)
                        .fontWeight(.semibold)
                }
                Spacer(minLength: 8)
                metric("收益率") {
                    AnimatedStockNumber(number: .rate(holdingProfit.rate), alignment: .trailing)
                        .foregroundStyle(direction(holdingProfit.rate))
                }
            }
        }
    }

    private func metric(_ label: String, @ViewBuilder value: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(label)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize()
            value()
                .font(.subheadline.weight(.medium))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct QuoteSummary: View {
    let quote: MarketQuote?

    var body: some View {
        let price = quotePrice(quote?.latest, currency: quote?.currency)
        let change = quote?.priceChange
        let difference = ((change ?? 0) > 0 ? "+" : "") + quotePrice(change, currency: quote?.currency)
        let rate = percent(quote?.changePercent)
        let tint = direction(quote?.changePercent ?? change)
        StockSummaryRow(
            price: Text(price).accessibilityLabel(Text("现价 " + price)),
            amount: Text(difference).foregroundStyle(tint).accessibilityLabel(Text("涨跌额 " + difference)),
            rate: Text(rate).foregroundStyle(tint).accessibilityLabel(Text("涨跌幅 " + rate))
        )
    }
}

private struct StockSummaryRow: View {
    let price: Text
    let amount: Text
    let rate: Text

    var body: some View {
        let main = price.font(.title2.weight(.semibold))
        let middle = amount.font(.callout.bold())
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                main
                Spacer(minLength: 0)
                middle
                Spacer(minLength: 0)
                rate
            }
            VStack(alignment: .leading, spacing: 3) {
                main
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    middle
                    Spacer(minLength: 0)
                    rate
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                main
                middle
                rate
            }
        }
        .font(.callout)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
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
