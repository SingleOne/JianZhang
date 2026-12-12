import Charts
import SwiftUI

struct StockFundsFlowView: View {
    let stock: Portfolio.Stock
    let store: PortfolioStore
    @State private var flow: StockFundsFlow?
    @State private var error: String?
    @State private var retry = 0
    @State private var completed: Request?
    @State private var verifying = false

    private struct Request: Equatable {
        let retry: Int
        let verification: Int
    }

    var body: some View {
        let request = Request(retry: retry, verification: store.eastmoney.recoveryRevision)
        let refreshing = completed != request

        List {
            if let flow, let recent = flow.points.last {
                Section("盘中累计净流入") {
                    LabeledContent("交易日", value: flow.tradingDate)
                    LabeledContent("数据时间", value: timeLabel(recent.time))
                    fund("主力", recent.main)
                    fund("超大单", recent.superLarge)
                    fund("大单", recent.large)
                    fund("中单", recent.medium)
                    fund("小单", recent.small)
                }
                Section("主力净流入走势（亿元）") {
                    trend(flow.points)
                }
            } else if error == nil {
                ProgressView("正在读取东方财富资金流向")
            }
            if store.eastmoney.challengeID != nil {
                Button("东方财富需要安全验证", systemImage: "hand.raised") { verifying = true }
            }
            if let error {
                Text(error).font(.footnote).foregroundStyle(.secondary)
                Button("重试") { retry += 1 }.disabled(refreshing)
            }
        }
        .monospacedDigit()
        .navigationTitle("资金流向")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                RefreshIconButton(title: "刷新资金流向", refreshing: refreshing) { retry += 1 }
            }
        }
        .sheet(isPresented: $verifying) {
            EastmoneyVerificationView(verification: store.eastmoney)
        }
        .task(id: request) {
            defer { if !Task.isCancelled { completed = request } }
            do {
                let received = try await store.stockFundsFlow(stock.id)
                try Task.checkCancellation()
                flow = received
                error = nil
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }

    private func fund(_ title: String, _ value: Double) -> some View {
        LabeledContent(title) {
            Text((value / 100_000_000).formatted(.number.precision(.fractionLength(2))) + " 亿元")
                .foregroundStyle(direction(value))
        }
    }

    private func trend(_ points: [StockFundsFlow.Point]) -> some View {
        Chart {
            RuleMark(y: .value("零线", 0.0)).foregroundStyle(.secondary.opacity(0.4))
            ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                if points.count == 1 {
                    PointMark(x: .value("时间", index), y: .value("主力净流入", point.main / 100_000_000))
                        .foregroundStyle(Color.accentColor)
                } else {
                    LineMark(x: .value("时间", index), y: .value("主力净流入", point.main / 100_000_000))
                        .foregroundStyle(Color.accentColor)
                }
            }
        }
        .chartXAxis {
            AxisMarks(values: points.count > 1 ? [0, points.count - 1] : [0]) { value in
                AxisValueLabel {
                    if let index = value.as(Int.self), points.indices.contains(index) {
                        Text(timeLabel(points[index].time)).font(.footnote)
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 4)) { value in
                AxisGridLine()
                AxisValueLabel {
                    if let level = value.as(Double.self) {
                        Text(level.formatted(.number.precision(.fractionLength(0...2)))).font(.footnote)
                    }
                }
            }
        }
        .frame(height: 160)
    }

    private func timeLabel(_ time: String) -> String {
        String(time.dropFirst(11).prefix(5))
    }
}
