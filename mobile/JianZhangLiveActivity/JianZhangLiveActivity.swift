import ActivityKit
import SwiftUI
import WidgetKit

@main
struct JianZhangLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MarketActivityAttributes.self) { context in
            MarketActivityCard(state: context.state, isStale: activityQuoteIsStale(context))
                .activityBackgroundTint(Color(uiColor: .secondarySystemBackground))
                .activitySystemActionForegroundColor(.primary)
                .widgetURL(context.state.link)
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    ActivityIdentity(state: state)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(state.percentageText)
                        .font(.headline)
                        .monospacedDigit()
                        .foregroundStyle(activityColor(state.directionValue))
                        .privacySensitive(state.isProfit)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(state.valueText)
                            .font(.title2.bold())
                            .foregroundStyle(activityColor(state.directionValue))
                            .privacySensitive(state.isProfit)
                        Spacer(minLength: 8)
                        ActivityTime(dataAt: state.dataAt, isStale: activityQuoteIsStale(context))
                    }
                    .monospacedDigit()
                    .padding(.top, 2)
                }
            } compactLeading: {
                if let code = state.code {
                    Text(code).font(.footnote).monospacedDigit().lineLimit(1)
                } else {
                    Image(systemName: "chart.line.uptrend.xyaxis")
                        .accessibilityLabel(state.display.title)
                }
            } compactTrailing: {
                Text(state.percentageText)
                    .font(.footnote.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(activityColor(state.directionValue))
                    .privacySensitive(state.isProfit)
            } minimal: {
                Image(systemName: "chart.line.uptrend.xyaxis")
                    .foregroundStyle(activityColor(state.directionValue))
                    .accessibilityLabel(state.title)
            }
            .widgetURL(state.link)
        }
    }
}

private struct MarketActivityCard: View {
    let state: MarketActivityAttributes.ContentState
    let isStale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                ActivityIdentity(state: state)
                Spacer(minLength: 8)
                ActivityTime(dataAt: state.dataAt, isStale: isStale)
            }

            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(state.valueText)
                    .font(.title2.bold())
                    .minimumScaleFactor(0.8)
                    .lineLimit(1)
                    .accessibilityLabel((state.isProfit ? "今日收益 " : "现价 ") + state.valueText)
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(state.percentageText)
                        .font(.headline)
                        .accessibilityLabel((state.isProfit ? "今日收益率 " : "涨跌幅 ") + state.percentageText)
                    if let change = state.changeText {
                        Text(change)
                            .font(.footnote)
                            .accessibilityLabel("涨跌额 " + change)
                    }
                }
            }
            .foregroundStyle(activityColor(state.directionValue))
            .privacySensitive(state.isProfit)
            .monospacedDigit()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

private struct ActivityIdentity: View {
    let state: MarketActivityAttributes.ContentState

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(state.title)
                .font(.subheadline.weight(.semibold))
            if let code = state.code {
                Text(code).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
            }
        }
        .lineLimit(1)
    }
}

private struct ActivityTime: View {
    let dataAt: Date?
    let isStale: Bool

    private static let formatter: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = .autoupdatingCurrent
        format.dateFormat = "MM-dd HH:mm"
        return format
    }()

    var body: some View {
        VStack(alignment: .trailing, spacing: 2) {
            if let dataAt {
                Text(Self.formatter.string(from: dataAt))
                    .accessibilityLabel("行情时间 " + Self.formatter.string(from: dataAt))
            }
            if isStale || dataAt == nil {
                Text("待更新")
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .monospacedDigit()
    }
}

private func activityQuoteIsStale(_ context: ActivityViewContext<MarketActivityAttributes>) -> Bool {
    context.isStale || (context.state.quoteExpiresAt.map { $0 <= Date() } ?? true)
}

private func activityColor(_ value: Double?) -> Color {
    guard let value, value != 0 else { return .primary }
    return value > 0 ? .red : .green
}
