import Charts
import SwiftUI

struct FullMarketOverviewView: View {
    let store: PortfolioStore
    let verify: () -> Void
    @State private var distribution: MarketDistributionSummary?
    @State private var funds: MarketFundsSummary?
    @State private var distributionError: String?
    @State private var fundsError: String?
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
            _ = await (breadth, money)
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
