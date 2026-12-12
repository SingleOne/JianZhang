import Charts
import SwiftUI

struct FullMarketOverviewView: View {
    let store: PortfolioStore
    let verify: () -> Void
    @State private var unavailable: String?
    @State private var distributionError: String?
    @State private var fundsError: String?
    @State private var turnoverError: String?
    @State private var retry = 0
    @State private var handledRetry = 0
    @State private var manualVerification: Int?
    @State private var activeLoad: UUID?

    private struct Request: Equatable {
        let retry: Int
        let verification: Int
    }

    var body: some View {
        let snapshot = store.marketOverview
        let request = Request(retry: retry, verification: store.eastmoney.recoveryRevision)
        let refreshing = activeLoad != nil || retry != handledRetry

        List {
            if store.eastmoney.challengeID != nil {
                Button("东方财富需要安全验证", systemImage: "hand.raised", action: verify)
            }
            Section("A 股涨跌分布") {
                if let distribution = snapshot.distribution { breadth(distribution) }
                loadStatus(distributionError, hasData: snapshot.distribution != nil, loading: "正在读取涨跌分布")
            }

            Section("沪深成交与主力资金") {
                if let funds = snapshot.funds {
                    LabeledContent("交易日", value: funds.tradingDate)
                    LabeledContent("成交总额", value: scaled(funds.totalTurnoverAmount, unit: "亿元"))
                    LabeledContent("成交总量", value: scaled(funds.totalVolumeLots, unit: "亿手"))
                    LabeledContent("主力流入", value: scaled(funds.mainInflow, unit: "亿元"))
                    LabeledContent("主力流出", value: scaled(funds.mainOutflow, unit: "亿元"))
                    LabeledContent("主力净流入") {
                        Text(scaled(funds.mainNetInflow, unit: "亿元"))
                            .foregroundStyle(direction(funds.mainNetInflow))
                    }
                }
                loadStatus(fundsError, hasData: snapshot.funds != nil, loading: "正在读取成交与资金数据")
            }

            Section("沪深 A 股成交额趋势") {
                if let turnover = snapshot.turnover {
                    MarketTurnoverTrend(history: turnover)
                }
                loadStatus(turnoverError, hasData: snapshot.turnover != nil, loading: "正在读取历史成交额")
                if turnoverError != nil {
                    Button("重试成交额趋势") { retry += 1 }
                        .disabled(refreshing)
                }
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("全市场概览")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                RefreshIconButton(title: "刷新全市场概览", refreshing: refreshing) { retry += 1 }
            }
        }
        .task(id: request) { await loadOverview(request) }
    }

    private func loadOverview(_ request: Request) async {
        let load = UUID()
        activeLoad = load
        defer { if activeLoad == load { activeLoad = nil } }

        let recoveredManualRefresh = manualVerification.map { request.verification > $0 } ?? false
        let manual = request.retry != handledRetry || recoveredManualRefresh
        handledRetry = request.retry
        unavailable = nil
        distributionError = nil
        fundsError = nil
        turnoverError = nil

        if !manual {
            do {
                let open = try await store.isMarketOverviewOpen()
                try Task.checkCancellation()
                guard open else {
                    unavailable = "A 股休市，暂无缓存数据"
                    return
                }
            } catch {
                if !Task.isCancelled { unavailable = "无法判断 A 股交易时段" }
                return
            }
        }

        manualVerification = nil
        async let breadth: Void = loadDistribution()
        async let money: Void = loadFunds()
        async let history: Void = loadTurnover()
        _ = await (breadth, money, history)

        if manual && !Task.isCancelled && store.eastmoney.challengeID != nil {
            manualVerification = request.verification
        }
    }

    @ViewBuilder
    private func loadStatus(_ error: String?, hasData: Bool, loading: String) -> some View {
        if let error {
            Text(error).font(.footnote).foregroundStyle(.secondary)
        } else if !hasData {
            if let unavailable {
                Text(unavailable).font(.footnote).foregroundStyle(.secondary)
            } else {
                ProgressView(loading)
            }
        }
    }

    @ViewBuilder
    private func breadth(_ snapshot: MarketDistributionSummary) -> some View {
        LabeledContent("交易日", value: snapshot.tradingDate)
        LabeledContent("上涨（含涨停）") {
            Text("\(snapshot.rising) 只 · 涨停 \(snapshot.limitUp) 只").foregroundStyle(.red)
        }
        LabeledContent("下跌（含跌停）") {
            Text("\(snapshot.falling) 只 · 跌停 \(snapshot.limitDown) 只").foregroundStyle(.green)
        }
        LabeledContent("平盘", value: "\(snapshot.flat) 只")
        Chart(snapshot.buckets) { bucket in
            BarMark(x: .value("涨跌区间", bucket.label), y: .value("股票数量", bucket.count))
                .foregroundStyle(bucket.direction == "up" ? Color.red : bucket.direction == "down" ? Color.green : Color.secondary)
                .accessibilityLabel(bucket.range)
                .accessibilityValue("\(bucket.count) 只")
        }
        .chartXAxis {
            AxisMarks(values: ["跌停", "平盘", "涨停"]) { value in
                AxisValueLabel {
                    if let label = value.as(String.self) { Text(label).font(.footnote) }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 4)) { value in
                AxisGridLine()
                AxisValueLabel {
                    if let count = value.as(Int.self) { Text(count.formatted()).font(.footnote) }
                }
            }
        }
        .frame(height: 152)
        DisclosureGroup("各涨跌区间") {
            ForEach(snapshot.buckets) { bucket in
                LabeledContent(bucket.label, value: "\(bucket.count) 只")
            }
        }
    }

    private func scaled(_ value: Double?, unit: String) -> String {
        guard let value else { return "--" }
        return (value / 100_000_000).formatted(.number.precision(.fractionLength(2))) + " " + unit
    }

    private func loadDistribution() async {
        do {
            try await store.refreshMarketDistribution()
        } catch {
            if !Task.isCancelled { distributionError = error.localizedDescription }
        }
    }

    private func loadTurnover() async {
        do {
            try await store.refreshMarketTurnoverHistory()
        } catch {
            if !Task.isCancelled { turnoverError = error.localizedDescription }
        }
    }

    private func loadFunds() async {
        do {
            try await store.refreshMarketFunds()
        } catch {
            if !Task.isCancelled { fundsError = error.localizedDescription }
        }
    }
}

private struct MarketTurnoverTrend: View {
    let history: MarketTurnoverHistory
    @State private var days = 20
    @State private var selection: Double?

    var body: some View {
        let points = Array(history.points.suffix(days))
        let end = max(0, points.count - 1)
        let ticks = Set([0, end / 2, end]).sorted().map(Double.init)
        let selected = selection.map { min(end, max(0, Int($0.rounded()))) }
        VStack(alignment: .leading, spacing: 8) {
            Picker("成交额趋势区间", selection: $days) {
                ForEach(history.ranges, id: \.self) { days in
                    Text("近 \(days) 日").tag(days)
                }
            }
            .pickerStyle(.segmented)

            if let point = selected.map({ points[$0] }) ?? points.last {
                LabeledContent(point.date, value: amount(point.hundredMillions) + " 亿元")
                    .font(.footnote)
            }
            Chart {
                ForEach(points.indices, id: \.self) { index in
                    let point = points[index]
                    if points.count == 1 {
                        PointMark(x: .value("交易日", Double(index)), y: .value("成交额", point.hundredMillions))
                            .foregroundStyle(Color.accentColor)
                    } else {
                        LineMark(x: .value("交易日", Double(index)), y: .value("成交额", point.hundredMillions))
                            .foregroundStyle(Color.accentColor)
                    }
                }
                if let selected {
                    RuleMark(x: .value("所选交易日", Double(selected)))
                        .foregroundStyle(.secondary)
                }
            }
            .chartXScale(domain: -0.5...max(0.5, Double(end) + 0.5))
            .chartXSelection(value: $selection)
            .chartYScale(domain: .automatic(includesZero: false))
            .chartXAxis {
                AxisMarks(values: ticks) { value in
                    AxisValueLabel {
                        if let index = value.as(Double.self).map(Int.init), points.indices.contains(index) {
                            Text(points[index].date.suffix(5)).font(.footnote)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { value in
                    AxisGridLine()
                    AxisValueLabel {
                        if let level = value.as(Double.self) { Text(amount(level)).font(.footnote) }
                    }
                }
            }
            .accessibilityLabel("沪深 A 股日成交额折线图，单位亿元")
            .frame(height: 175)

            Text("\(history.sourceLabel) · \(points.count) 个已收盘交易日")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .onChange(of: days) { _, _ in selection = nil }
        .onChange(of: history.fetchedAt) { _, _ in selection = nil }
    }

    private func amount(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...2)))
    }
}
