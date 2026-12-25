import SwiftUI

struct HoldingsOverviewView<Header: View>: View {
    @AppStorage("holding-stock-sort") private var sort = HoldingSort.standard
    let store: PortfolioStore
    let connectLedger: () -> Void
    let openStockRoute: (PortfolioView.Route) -> Void
    @ViewBuilder let header: () -> Header

    var body: some View {
        List {
            Section {
                header()
                    .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
            .listSectionSeparator(.hidden)

            if let portfolio = store.portfolio {
                Section {
                    NavigationLink(value: PortfolioView.Route.profitCalendar) {
                        Label("收益日历", systemImage: "calendar")
                    }
                }
                let holdings = portfolio.holdings
                if holdings.isEmpty {
                    ContentUnavailableView("暂无持仓", systemImage: "chart.pie")
                } else {
                    totals(portfolio.summary, stockCount: holdings.count)

                    let alerts = portfolio.triggeredAlertDirections
                    Section {
                        ForEach(sortedHoldings(holdings)) { stock in
                            let directions = alerts[stock.id] ?? []
                            NavigationLink(value: PortfolioView.Route.detail(stock.id)) {
                                holdingRow(stock)
                            }
                            .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                            .listRowBackground(
                                StockRowBackground(tint: stock.holdingProfit?.tint, markerRate: stock.holdingProfit?.rate,
                                                   alerts: directions)
                            )
                            .accessibilityHint(directions.isEmpty ? "" : "有已触发的提醒")
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                StockSwipeActions(stockID: stock.id, open: openStockRoute)
                            }
                        }
                    } header: {
                        HStack {
                            Text("个股持仓")
                            Spacer(minLength: 8)
                            Menu {
                                Picker("个股持仓排序", selection: $sort) {
                                    ForEach(HoldingSort.allCases, id: \.self) { option in
                                        Text(option.rawValue).tag(option)
                                    }
                                }
                            } label: {
                                Label(sort == .standard ? "排序" : sort.rawValue, systemImage: "arrow.up.arrow.down")
                            }
                            .accessibilityLabel("个股持仓排序")
                            .accessibilityValue(sort.rawValue)
                        }
                    }
                }
            } else {
                PortfolioLedgerPrompt(store: store, connect: connectLedger)
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("持仓")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refreshManually(syncLedger: true) }
    }

    private func sortedHoldings(_ stocks: [Portfolio.Stock]) -> [Portfolio.Stock] {
        guard sort != .standard else { return stocks }
        return stocks.enumerated().sorted { left, right in
            let a = sort.value(for: left.element) ?? -.infinity
            let b = sort.value(for: right.element) ?? -.infinity
            return a == b ? left.offset < right.offset : a > b
        }.map(\.element)
    }

    private func totals(_ summary: Portfolio.Summary, stockCount: Int) -> some View {
        Section {
            LabeledContent("持仓股票", value: stockCount.formatted() + " 只")
            LabeledContent("持仓市值", value: amount(summary.marketValue, currency: "CNY"))
            LabeledContent("持仓成本", value: amount(summary.costBasis, currency: "CNY"))
        } header: {
            Text("持仓合计")
        } footer: {
            if summary.unconvertedPositionCount > 0 {
                Text("部分持仓缺少行情或折算数据，金额仅统计可计价部分。")
                    .font(.footnote)
            }
        }
    }

    private func holdingRow(_ stock: Portfolio.Stock) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                let name = Text(stock.name).font(.headline)
                let code = Text(stock.code + (stock.market.map { " · " + $0 } ?? ""))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        name
                        code
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        name
                        code
                    }
                }
                Spacer(minLength: 0)
                let price = StockNumber.price(stock.quote?.latest, currency: stock.quote?.currency)
                AnimatedStockNumber(number: price, alignment: .trailing)
                    .font(.headline)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .layoutPriority(1)
                    .accessibilityLabel("现价 " + price.text)
            }
            if let position = stock.position, let profit = stock.holdingProfit {
                HoldingSummary(position: position, metrics: stock.metrics, holdingProfit: profit)
            }
        }
    }
}

private enum HoldingSort: String, CaseIterable {
    case standard = "默认"
    case quantity = "持仓数量"
    case amount = "持仓金额"
    case profit = "持仓收益"
    case rate = "持仓收益率"
    case age = "持仓时间"

    func value(for stock: Portfolio.Stock) -> Double? {
        switch self {
        case .standard: return nil
        case .quantity: return stock.position?.quantity
        case .amount:
            return stock.metrics?.cnyMarketValue ??
                (stock.position?.currency == "CNY" ? stock.metrics?.marketValue : nil)
        case .profit:
            guard let profit = stock.holdingProfit, profit.currency == "CNY" else { return nil }
            return profit.value
        case .rate: return stock.holdingProfit?.rate
        case .age: return stock.position?.holdingDays.map(Double.init)
        }
    }
}

struct HoldingProfit {
    let value: Double?
    let currency: String
    let rate: Double?

    var tint: Color? {
        guard let value, value != 0 else { return nil }
        return direction(value)
    }

    var amountText: String {
        amount(value, currency: currency)
    }

    var text: String {
        (value ?? 0) > 0 ? "+" + amountText : amountText
    }
}

extension Portfolio.Stock {
    var holdingProfit: HoldingProfit? {
        guard let position else { return nil }
        if let cny = metrics?.cnyTotalProfit {
            return HoldingProfit(value: cny, currency: "CNY", rate: metrics?.cnyProfitPercent)
        }
        return HoldingProfit(value: metrics?.totalProfit, currency: position.currency, rate: metrics?.profitPercent)
    }
}

struct StockRowBackground: View {
    @Environment(\.colorScheme) private var colorScheme
    let tint: Color?
    var markerRate: Double?
    var alerts: Set<MarketAlertRule.Direction> = []

    var body: some View {
        Color(uiColor: .secondarySystemGroupedBackground)
            .overlay {
                if let tint {
                    LinearGradient(
                        colors: [tint.opacity(colorScheme == .dark ? 0.16 : 0.10), tint.opacity(0)],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                }
            }
            .overlay {
                if !alerts.isEmpty {
                    StockAlertHighlight(directions: alerts)
                }
            }
            .overlay(alignment: .leading) {
                if let rate = markerRate, rate != 0 {
                    GeometryReader { geometry in
                        let fraction = min(abs(rate) / 100, 1)
                        let height = min(geometry.size.height, max(3, geometry.size.height * fraction))
                        Capsule()
                            .fill(direction(rate))
                            .frame(width: 3, height: height)
                            .frame(maxHeight: .infinity)
                    }
                    .padding(.leading, 4)
                    .padding(.vertical, 8)
                }
            }
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}

private struct StockAlertHighlight: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let directions: Set<MarketAlertRule.Direction>

    var body: some View {
        let upward = directions.contains(.up)
        let downward = directions.contains(.down)
        let color: Color = upward ? .red : .green

        if reduceMotion || scenePhase != .active {
            if upward && downward {
                LinearGradient(colors: [.red.opacity(0.23), .green.opacity(0.23)],
                               startPoint: .leading, endPoint: .trailing)
            } else {
                color.opacity(0.23)
            }
        } else {
            TimelineView(.animation(minimumInterval: 1.0 / 30)) { timeline in
                let phase = (timeline.date.timeIntervalSinceReferenceDate / 1.4).truncatingRemainder(dividingBy: 2)
                let tint: Color = upward && downward && phase >= 1 ? .green : color
                let strength = (1 - cos(phase * 2 * .pi)) / 2
                tint.opacity(0.34)
                    .background(Color(uiColor: .secondarySystemGroupedBackground))
                    .opacity(strength)
            }
        }
    }
}
