import Charts
import SwiftUI

struct FullMarketOverviewView: View {
    let store: PortfolioStore
    let verify: () -> Void
    @State private var distribution: MarketDistributionSummary?
    @State private var funds: MarketFundsSummary?
    @State private var turnover: MarketTurnoverHistory?
    @State private var distributionError: String?
    @State private var fundsError: String?
    @State private var turnoverError: String?
    @State private var retry = 0

    private struct Request: Equatable {
        let retry: Int
        let verification: Int
    }

    var body: some View {
        List {
            if store.eastmoney.challengeID != nil {
                Button("东方财富需要安全验证", systemImage: "hand.raised", action: verify)
            }
            Section("A 股涨跌分布") {
                if let distribution { breadth(distribution) }
                if let distributionError {
                    Text(distributionError).font(.footnote).foregroundStyle(.secondary)
                } else if distribution == nil {
                    ProgressView("正在读取涨跌分布")
                }
            }

            Section("沪深成交与主力资金") {
                if let funds {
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
                if let fundsError {
                    Text(fundsError).font(.footnote).foregroundStyle(.secondary)
                } else if funds == nil {
                    ProgressView("正在读取成交与资金数据")
                }
            }

            Section("沪深 A 股成交额趋势") {
                if let turnover {
                    MarketTurnoverTrend(history: turnover)
                }
                if let turnoverError {
                    Text(turnoverError).font(.footnote).foregroundStyle(.secondary)
                    Button("重试成交额趋势") { retry += 1 }
                } else if turnover == nil {
                    ProgressView("正在读取历史成交额")
                }
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("全市场概览")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("刷新全市场概览", systemImage: "arrow.clockwise") { retry += 1 }
            }
        }
        .task(id: Request(retry: retry, verification: store.eastmoney.recoveryRevision)) {
            async let breadth: Void = loadDistribution()
            async let money: Void = loadFunds()
            async let history: Void = loadTurnover()
            _ = await (breadth, money, history)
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
            let value = try await store.marketDistribution()
            try Task.checkCancellation()
            distribution = value
            distributionError = nil
        } catch {
            if !Task.isCancelled { distributionError = error.localizedDescription }
        }
    }

    private func loadTurnover() async {
        do {
            let value = try await store.marketTurnoverHistory()
            try Task.checkCancellation()
            turnover = value
            turnoverError = nil
        } catch {
            if !Task.isCancelled { turnoverError = error.localizedDescription }
        }
    }

    private func loadFunds() async {
        do {
            let value = try await store.marketFunds()
            try Task.checkCancellation()
            funds = value
            fundsError = nil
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
