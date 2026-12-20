import SwiftUI

struct StockDetailView: View {
    enum Page {
        case overview, tPosition
    }

    @Environment(\.colorScheme) private var colorScheme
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
                        Image(uiImage: StockActionIcons.tPosition)
                    }
                    .accessibilityLabel("T 仓管理")
                }
            }
            if showsLedger && !stock.tradeAccounts.isEmpty {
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
            Section("持仓") {
                HoldingSummary(position: position, metrics: stock.metrics, holdingProfit: profit, prominent: true)
                    .listRowBackground(
                        Color(uiColor: .secondarySystemGroupedBackground)
                            .overlay(profit.tint?.opacity(colorScheme == .dark ? 0.10 : 0.06) ?? .clear)
                    )
            }
        }

        Section {
            StockChartsView(stock: stock, store: store, paused: recording)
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
    @Environment(\.dynamicTypeSize) private var typeSize
    let position: Portfolio.Stock.Position
    let metrics: Portfolio.Metrics?
    let holdingProfit: HoldingProfit
    var prominent = false

    private var todayProfit: HoldingProfit {
        let cny = metrics?.cnyTodayProfit
        return HoldingProfit(value: cny ?? metrics?.todayProfit, currency: cny == nil ? position.currency : "CNY",
                             rate: metrics?.todayProfitPercent)
    }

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
        Group {
            if prominent {
                detailCard
            } else {
                summaryGrid
            }
        }
        .padding(.vertical, prominent ? 8 : 0)
    }

    private var summaryGrid: some View {
        let center: HorizontalAlignment = typeSize.isAccessibilitySize ? .leading : .center
        let trailing: HorizontalAlignment = typeSize.isAccessibilitySize ? .leading : .trailing
        let columns = typeSize.isAccessibilitySize
            ? [GridItem(.flexible(), alignment: .leading)]
            : [
                GridItem(.flexible(), spacing: 6, alignment: .leading),
                GridItem(.flexible(), spacing: 6, alignment: .center),
                GridItem(.flexible(), alignment: .trailing)
            ]

        return LazyVGrid(columns: columns, alignment: .leading, spacing: 6) {
            metric("持仓数量") { Text(quantity) }
            metric(metrics?.holdingCost == nil ? "账本成本价" : "持仓成本价", alignment: center) {
                AnimatedStockNumber(number: cost, alignment: center)
            }
            metric("持仓时间", alignment: trailing) {
                Text(position.holdingDays.map { $0.formatted() + " 天" } ?? "--")
            }
            metric("持仓市值") { AnimatedStockNumber(number: marketValue) }
            metric("持仓收益", alignment: center) {
                AnimatedStockNumber(number: .money(holdingProfit.value, currency: holdingProfit.currency), alignment: center)
                    .foregroundStyle(holdingProfit.tint ?? .primary)
                    .fontWeight(.semibold)
            }
            metric("持仓收益率", alignment: trailing) {
                AnimatedStockNumber(number: .rate(holdingProfit.rate), alignment: trailing)
                    .foregroundStyle(direction(holdingProfit.rate))
            }
        }
    }

    private var detailCard: some View {
        let today = todayProfit
        let count = Text(quantity).accessibilityLabel("持仓数量 " + quantity)
        let unitCost = Text("成本 " + cost.text)
        let holdingRate = rateText(holdingProfit, label: "持仓收益率")
        let todayRate = rateText(today, label: "今日收益率")
        let todayValue = Text(today.text).foregroundStyle(today.tint ?? .primary)

        return ViewThatFits(in: .horizontal) {
            Grid(horizontalSpacing: 8, verticalSpacing: 12) {
                GridRow(alignment: .firstTextBaseline) {
                    count.fixedSize(horizontal: true, vertical: false)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    holdingRate.fixedSize(horizontal: true, vertical: false)
                        .frame(maxWidth: .infinity)
                    unitCost.fixedSize(horizontal: true, vertical: false)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                detailProfit.gridCellColumns(3)
                GridRow(alignment: .firstTextBaseline) {
                    Text("今日收益").fixedSize(horizontal: true, vertical: false)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    todayRate.fixedSize(horizontal: true, vertical: false)
                        .frame(maxWidth: .infinity)
                    todayValue.fixedSize(horizontal: true, vertical: false)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }

            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    count
                    holdingRate
                    unitCost
                }
                detailProfit
                VStack(alignment: .leading, spacing: 4) {
                    Text("今日收益")
                    todayRate
                    todayValue
                }
            }
        }
        .font(.callout)
        .lineLimit(nil)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var detailProfit: some View {
        Text(holdingProfit.text)
            .font(.title2.bold())
            .foregroundStyle(holdingProfit.tint ?? .primary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .accessibilityLabel("持仓收益 " + holdingProfit.text)
    }

    private func rateText(_ profit: HoldingProfit, label: String) -> some View {
        let text = percent(profit.rate)
        return Text(text)
            .foregroundStyle(direction(profit.rate))
            .accessibilityLabel(label + " " + text)
    }

    private func metric(_ label: String, alignment: HorizontalAlignment = .leading,
                        @ViewBuilder value: () -> some View) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            Text(label)
                .font(.footnote)
                .foregroundStyle(.secondary)
            value()
                .font(.callout.weight(.medium))
        }
        .fixedSize(horizontal: false, vertical: true)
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
