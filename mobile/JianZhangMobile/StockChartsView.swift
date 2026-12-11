import Charts
import SwiftUI

struct StockChartsView: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("stock-chart-adjustment") private var adjustment = StockChartAdjustment.forward
    @State private var period = StockChartPeriod.intraday
    @State private var charts: [StockChartRequest: StockChartData] = [:]
    @State private var errors: [StockChartRequest: String] = [:]
    @State private var retry = 0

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
                StockPricePlot(data: chart, period: period, currency: currency)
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
        guard refresh.automatic else { return }

        do {
            let interval = try await store.chartRefreshInterval(refresh.request.period)
            var wasOpen = try await store.isChartMarketOpen(refresh.request.quoteId)
            while !Task.isCancelled {
                try await Task.sleep(for: wasOpen ? interval : .seconds(30))
                let open = try await store.isChartMarketOpen(refresh.request.quoteId)
                if open || wasOpen { await load(refresh.request) }
                wasOpen = open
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

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let bar = selectedBar ?? data.bars.last {
                inspector(bar)
            }

            Chart {
                if period == .intraday, let reference = data.previousClose {
                    RuleMark(y: .value("昨收", reference))
                        .foregroundStyle(.secondary.opacity(0.55))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                }

                ForEach(data.bars) { bar in
                    if period == .intraday {
                        LineMark(x: .value("时间", Double(bar.x)), y: .value("价格", bar.close),
                                 series: .value("曲线", "价格"))
                            .foregroundStyle(.blue)
                        if let average = bar.averagePrice {
                            LineMark(x: .value("时间", Double(bar.x)), y: .value("均价", average),
                                     series: .value("曲线", "均价"))
                                .foregroundStyle(.orange)
                        }
                        if data.bars.count == 1 {
                            PointMark(x: .value("时间", Double(bar.x)), y: .value("价格", bar.close))
                                .foregroundStyle(.blue)
                        }
                    } else {
                        RuleMark(x: .value("时间", Double(bar.x)), yStart: .value("最低", bar.low),
                                 yEnd: .value("最高", bar.high))
                            .foregroundStyle(direction(bar.close - bar.open))
                        if bar.open == bar.close {
                            RuleMark(xStart: .value("开始", Double(bar.x) - 0.28),
                                     xEnd: .value("结束", Double(bar.x) + 0.28), y: .value("价格", bar.close))
                                .foregroundStyle(.secondary)
                        } else {
                            RectangleMark(xStart: .value("开始", Double(bar.x) - 0.28),
                                          xEnd: .value("结束", Double(bar.x) + 0.28),
                                          yStart: .value("下沿", min(bar.open, bar.close)),
                                          yEnd: .value("上沿", max(bar.open, bar.close)))
                                .foregroundStyle(direction(bar.close - bar.open))
                        }
                    }
                }

                if let selectedBar {
                    RuleMark(x: .value("所选时间", Double(selectedBar.x)))
                        .foregroundStyle(.secondary)
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }
            }
            .chartXScale(domain: xDomain)
            .chartYScale(domain: priceDomain)
            .chartXSelection(value: $selection)
            .chartXAxis {
                AxisMarks(values: data.axis.map { Double($0.x) }) { value in
                    AxisGridLine()
                    AxisValueLabel {
                        if let x = value.as(Double.self), let tick = data.axis.first(where: { Double($0.x) == x }) {
                            Text(tick.title).font(.footnote)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { value in
                    AxisGridLine()
                    AxisValueLabel {
                        if let price = value.as(Double.self) {
                            Text(price.formatted(.number.precision(.fractionLength(2...3)))).font(.footnote)
                        }
                    }
                }
            }
            .frame(height: 210)
            .accessibilityLabel(period.title + "价格走势图")

            if data.bars.contains(where: { $0.volume > 0 }) {
                volumePlot
            }

            Text(metadata)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .monospacedDigit()
        .onChange(of: data.tradingDate) { _, _ in selection = nil }
    }

    private func inspector(_ bar: StockChartData.Bar) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            if period == .intraday {
                Text("\(bar.time.suffix(5))  价格 \(quotePrice(bar.close, currency: currency))")
                    .foregroundStyle(.blue)
                if let average = bar.averagePrice {
                    Text("均价 \(quotePrice(average, currency: currency))").foregroundStyle(.orange)
                }
            } else {
                Text(bar.time).foregroundStyle(.secondary)
                Text("开 \(quotePrice(bar.open, currency: currency))  收 \(quotePrice(bar.close, currency: currency))")
                Text("高 \(quotePrice(bar.high, currency: currency))  低 \(quotePrice(bar.low, currency: currency))")
            }
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }

    private var volumePlot: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("成交量").font(.footnote).foregroundStyle(.secondary)
            Chart(data.bars) { bar in
                // One x-axis unit per slot. Leave a gap between adjacent bars.
                let x = Double(bar.x)
                RectangleMark(xStart: .value("开始", x - 0.36), xEnd: .value("结束", x + 0.36),
                              yStart: .value("基线", 0.0), yEnd: .value("成交量", bar.volume))
                    .accessibilityValue(bar.volume.formatted())
                    .foregroundStyle(direction(bar.close - bar.open).opacity(0.65))
            }
            .chartXScale(domain: xDomain)
            .chartXAxis(.hidden)
            .chartYAxis(.hidden)
            .frame(height: 55)
        }
    }

    private var metadata: String {
        let context = period == .intraday ? "\(data.intervalMinutes ?? 1) 分钟" : data.adjustment.title
        return "\(data.source.title) · \(context) · \(data.tradingDate)"
    }
}
