import Charts
import SwiftUI

struct StockChartsView: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("stock-chart-adjustment") private var adjustment = StockChartAdjustment.forward
    @State private var period = StockChartPeriod.intraday
    @State private var charts: [StockChartRequest: StockChartData] = [:]
    @State private var errors: [StockChartRequest: String] = [:]
    @State private var retry = 0
    @State private var marketClosed = false

    let stock: Portfolio.Stock
    let store: PortfolioStore
    let paused: Bool

    private struct RefreshID: Equatable {
        let request: StockChartRequest
        let canLoad: Bool
        let automatic: Bool
        let retry: Int
        let eastmoneyRecovery: Int
    }

    var body: some View {
        let request = StockChartRequest(quoteId: stock.id, period: period,
                                        adjustment: period == .intraday ? .none : adjustment)
        let refresh = RefreshID(request: request, canLoad: scenePhase == .active && !paused,
                                automatic: store.quoteRefreshSettings.enabled, retry: retry,
                                eastmoneyRecovery: store.eastmoney.recoveryRevision)

        VStack(alignment: .leading, spacing: 10) {
            Picker("图表周期", selection: $period) {
                ForEach(StockChartPeriod.allCases, id: \.self) { item in
                    Text(item.title).tag(item)
                }
            }
            .pickerStyle(.segmented)

            if period != .intraday {
                Picker("复权", selection: $adjustment) {
                    ForEach(StockChartAdjustment.allCases, id: \.self) { item in
                        Text(item.title).tag(item)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .font(.footnote)
            }

            if let chart = charts[request] {
                let currency = stock.quote?.currency ?? (stock.market == "US" ? "USD" : stock.market == "HK" ? "HKD" : "CNY")
                StockPricePlot(data: chart, period: period, currency: currency,
                               marketClosed: marketClosed, quote: stock.quote)
                    .id(request)
            } else if errors[request] == nil {
                ProgressView("正在读取\(period.title)行情")
                    .frame(maxWidth: .infinity, minHeight: 180)
            }

            if let error = errors[request] {
                HStack {
                    Text(error).foregroundStyle(.secondary)
                    Spacer(minLength: 8)
                    Button("重试") { retry += 1 }.buttonStyle(.borderless)
                }
                .font(.footnote)
            }
        }
        .padding(.vertical, 4)
        .task(id: refresh) {
            await monitor(refresh)
        }
    }

    private func monitor(_ refresh: RefreshID) async {
        guard refresh.canLoad else { return }
        await load(refresh.request)
        guard refresh.automatic || refresh.request.period == .intraday else { return }

        do {
            let interval = try await store.chartRefreshInterval(refresh.request.period)
            var open = try await store.isChartMarketOpen(refresh.request.quoteId)
            while !Task.isCancelled {
                marketClosed = !open
                try await Task.sleep(for: refresh.automatic && open ? interval : .seconds(30))
                let wasOpen = open
                open = try await store.isChartMarketOpen(refresh.request.quoteId)
                if refresh.automatic && (open || wasOpen) { await load(refresh.request) }
            }
        } catch {
            if !Task.isCancelled { errors[refresh.request] = error.localizedDescription }
        }
    }

    private func load(_ request: StockChartRequest) async {
        do {
            let result = try await store.stockChart(request)
            try Task.checkCancellation()
            if let previous = charts[request] {
                let older = result.tradingDate < previous.tradingDate ||
                    (result.tradingDate == previous.tradingDate &&
                     (result.bars.last?.time ?? "") < (previous.bars.last?.time ?? ""))
                let coarser = request.period == .intraday && result.tradingDate == previous.tradingDate &&
                    previous.intervalMinutes == 1 && result.intervalMinutes == 5
                if older || coarser {
                    errors[request] = "已保留较新或更细的图表数据"
                    return
                }
            }
            charts[request] = result
            errors[request] = nil
        } catch {
            if !Task.isCancelled { errors[request] = error.localizedDescription }
        }
    }
}

private struct StockPricePlot: View {
    let data: StockChartData
    let period: StockChartPeriod
    let currency: String
    let marketClosed: Bool
    let quote: MarketQuote?
    @State private var selection: Double?

    private var selectedBar: StockChartData.Bar? {
        guard let selection else { return nil }
        return data.bars.min { abs(Double($0.x) - selection) < abs(Double($1.x) - selection) }
    }

    private var xDomain: ClosedRange<Double> {
        -0.5...max(0.5, Double(data.lastX) + 0.5)
    }

    private var priceDomain: ClosedRange<Double> {
        let lows = period == .intraday
            ? data.bars.flatMap { [$0.close, $0.averagePrice ?? $0.close] }
            : data.bars.map(\.low)
        let highs = period == .intraday ? lows : data.bars.map(\.high)
        let reference = period == .intraday ? data.previousClose : nil
        let minimum = (lows + [reference].compactMap { $0 }).min() ?? 0
        let maximum = (highs + [reference].compactMap { $0 }).max() ?? 1
        let padding = max((maximum - minimum) * 0.06, maximum * 0.001)
        return (minimum - padding)...(maximum + padding)
    }

    private var intradayTint: Color {
        guard let reference = data.previousClose, let last = data.bars.last, last.close != reference else {
            return .blue
        }
        return direction(last.close - reference)
    }

    var body: some View {
        let intraday = period == .intraday
        let prices = priceDomain
        let priceSpan = prices.upperBound - prices.lowerBound
        let maximumVolume = data.bars.lazy.map(\.volume).max() ?? 0
        let includesVolume = maximumVolume > 0
        let volumeHeight = includesVolume ? priceSpan * 0.29 : 0
        let volumeBase = prices.lowerBound - volumeHeight * 1.14
        let yDomain = volumeBase...prices.upperBound
        let yAxisPosition: AxisMarkPosition = intraday ? .trailing : .leading
        let tint = intradayTint
        let fill = LinearGradient(
            colors: [tint.opacity(0.23), tint.opacity(0)],
            startPoint: .top,
            endPoint: UnitPoint(x: 0.5, y: priceSpan / (yDomain.upperBound - yDomain.lowerBound))
        )
        let selected = selectedBar
        let current = selected ?? data.bars.last

        VStack(alignment: .leading, spacing: 6) {
            if let current {
                inspector(current, session: intraday && marketClosed && selected == nil)
            }

            Chart {
                ForEach(data.bars) { bar in
                    if includesVolume {
                        let top = volumeBase + volumeHeight * (bar.volume / maximumVolume)
                        volumeBar(bar, base: volumeBase, top: top)
                    }

                    if intraday {
                        let x = Double(bar.x)
                        AreaMark(x: .value("时间", x), yStart: .value("下沿", prices.lowerBound),
                                 yEnd: .value("价格", bar.close))
                            .interpolationMethod(.linear)
                            .foregroundStyle(fill)
                            .alignsMarkStylesWithPlotArea()
                            .accessibilityHidden(true)

                        LineMark(x: .value("时间", x), y: .value("价格", bar.close),
                                 series: .value("曲线", "价格"))
                            .interpolationMethod(.linear)
                            .foregroundStyle(tint)
                            .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .bevel))

                        if let average = bar.averagePrice {
                            LineMark(x: .value("时间", x), y: .value("均价", average),
                                     series: .value("曲线", "均价"))
                                .foregroundStyle(.orange.opacity(0.55))
                                .lineStyle(StrokeStyle(lineWidth: 0.75, dash: [2, 2]))
                        }
                    } else {
                        candlestick(bar)
                    }
                }

                if intraday, let reference = data.previousClose {
                    RuleMark(y: .value("昨收", reference))
                        .foregroundStyle(.secondary.opacity(0.55))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [2, 3]))
                }

                if includesVolume {
                    RuleMark(y: .value("成交量上沿", volumeBase + volumeHeight))
                        .foregroundStyle(.secondary.opacity(0.18))
                        .lineStyle(StrokeStyle(lineWidth: 0.5))
                        .accessibilityHidden(true)
                }

                if let selected {
                    RuleMark(x: .value("所选时间", Double(selected.x)))
                        .foregroundStyle(.secondary.opacity(0.65))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }

                if intraday, let current {
                    PointMark(x: .value("时间", Double(current.x)), y: .value("价格", current.close))
                        .symbolSize(selected == nil ? 21 : 38)
                        .foregroundStyle(tint)
                        .accessibilityHidden(true)
                }
            }
            .chartXScale(domain: xDomain, range: .plotDimension(padding: 0))
            .chartYScale(domain: yDomain, range: .plotDimension(padding: 0))
            .chartXSelection(value: $selection)
            .chartXAxis {
                AxisMarks(values: data.axis.map { Double($0.x) }) { value in
                    AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5))
                        .foregroundStyle(.secondary.opacity(0.20))
                    if let x = value.as(Double.self), let tick = data.axis.first(where: { Double($0.x) == x }) {
                        AxisValueLabel(anchor: intraday ? timeLabelAnchor(tick.x) : nil) {
                            Text(tick.title).font(.footnote)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: yAxisPosition, values: .automatic(desiredCount: 4)) { value in
                    if let price = value.as(Double.self), prices.contains(price) {
                        AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5))
                            .foregroundStyle(.secondary.opacity(0.20))
                        AxisValueLabel {
                            Text(price.formatted(.number.precision(.fractionLength(2...4)))).font(.footnote)
                        }
                    }
                }
                if includesVolume {
                    AxisMarks(position: yAxisPosition, values: [volumeBase + volumeHeight / 2]) {
                        AxisValueLabel {
                            Text("成交量").font(.footnote)
                        }
                    }
                }
            }
            .frame(height: includesVolume ? 265 : 210)
            .accessibilityLabel(period.title + (includesVolume ? "价格与成交量走势图" : "价格走势图"))

            Text(metadata)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .monospacedDigit()
        .onChange(of: data.tradingDate) { _, _ in selection = nil }
    }

    private func timeLabelAnchor(_ x: Int) -> UnitPoint {
        if x == 0 { return .topLeading }
        if x == data.lastX { return .topTrailing }
        return .top
    }

    @ChartContentBuilder
    private func candlestick(_ bar: StockChartData.Bar) -> some ChartContent {
        let x = Double(bar.x)
        RuleMark(x: .value("时间", x), yStart: .value("最低", bar.low), yEnd: .value("最高", bar.high))
            .foregroundStyle(direction(bar.close - bar.open))
        if bar.open == bar.close {
            RuleMark(xStart: .value("开始", x - 0.28), xEnd: .value("结束", x + 0.28),
                     y: .value("价格", bar.close))
                .foregroundStyle(.secondary)
        } else {
            RectangleMark(xStart: .value("开始", x - 0.28), xEnd: .value("结束", x + 0.28),
                          yStart: .value("下沿", min(bar.open, bar.close)),
                          yEnd: .value("上沿", max(bar.open, bar.close)))
                .foregroundStyle(direction(bar.close - bar.open))
        }
    }

    private func volumeBar(_ bar: StockChartData.Bar, base: Double, top: Double) -> some ChartContent {
        // One x-axis unit per slot. Leave a gap between adjacent bars.
        let x = Double(bar.x)
        return RectangleMark(xStart: .value("开始", x - 0.36), xEnd: .value("结束", x + 0.36),
                             yStart: .value("基线", base), yEnd: .value("成交量", top))
            .accessibilityValue(bar.volume.formatted())
            .foregroundStyle(direction(bar.close - bar.open).opacity(0.55))
    }

    private func inspector(_ bar: StockChartData.Bar, session: Bool) -> some View {
        let snapshot = session ? data.quoteAtLastMinute(quote) : nil
        let volumeValue = session ? (snapshot?.volume ?? data.bars.reduce(0) { $0 + $1.volume }) : bar.volume
        let lots = snapshot?.volumeUnit.map { $0 == "lot" } ?? (currency == "CNY")
        let unit = session ? (lots ? "手" : "股") : ""
        let compactVolume = volumeValue.formatted(.number.notation(.compactName).precision(.fractionLength(0...2)))
        let volume = Text("成交量 \(compactVolume)\(unit)")
            .accessibilityLabel("成交量 \(volumeValue.formatted())\(unit)")

        return Group {
            if period == .intraday {
                let time = Text(session ? data.tradingDate : String(bar.time.suffix(5))).foregroundStyle(.secondary)
                let price = Text("价格 \(quotePrice(bar.close, currency: currency))")
                    .foregroundStyle(intradayTint)
                let average = Text("均价 \(quotePrice(bar.averagePrice ?? snapshot?.averagePrice, currency: currency))")
                    .foregroundStyle(.orange)
                let metrics = HStack(alignment: .firstTextBaseline, spacing: 8) {
                    price
                    average
                    volume
                }

                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        time
                        metrics
                    }
                    .fixedSize(horizontal: true, vertical: false)

                    VStack(alignment: .leading, spacing: 3) {
                        time
                        metrics
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        time
                        price
                        average
                        volume
                    }
                }
            } else {
                Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 3) {
                    GridRow(alignment: .firstTextBaseline) {
                        Text(bar.time).foregroundStyle(.secondary)
                        Text("开 \(quotePrice(bar.open, currency: currency))")
                        Text("收 \(quotePrice(bar.close, currency: currency))")
                    }
                    GridRow(alignment: .firstTextBaseline) {
                        volume
                        Text("高 \(quotePrice(bar.high, currency: currency))")
                        Text("低 \(quotePrice(bar.low, currency: currency))")
                    }
                }
            }
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }

    private var metadata: String {
        let context = period == .intraday ? "\(data.intervalMinutes ?? 1) 分钟" : data.adjustment.title
        return "\(data.source.title) · \(context) · \(data.tradingDate)"
    }
}
