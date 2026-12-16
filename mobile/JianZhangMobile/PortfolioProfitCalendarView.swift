import SwiftUI

struct PortfolioProfitCalendarView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let store: PortfolioStore
    let verify: () -> Void
    @State private var anchor = Date()
    @State private var annual = false
    @State private var completed: Request?
    @State private var result: ProfitCalendarResult?
    @State private var failure: String?
    @State private var selectedDay: String?
    @State private var retry = 0

    private struct Request: Equatable {
        let start: String
        let annual: Bool
        let revision: UUID
        let verification: Int
        let retry: Int
    }

    private static let calendar: Calendar = {
        var value = Calendar(identifier: .gregorian)
        value.timeZone = TimeZone(identifier: "Asia/Shanghai")!
        value.firstWeekday = 2
        return value
    }()
    private static let dateKey: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private var component: Calendar.Component { annual ? .year : .month }
    private var start: Date { Self.calendar.dateInterval(of: component, for: anchor)!.start }
    private var isCurrent: Bool { Self.calendar.isDate(start, equalTo: Date(), toGranularity: component) }

    var body: some View {
        let request = Request(
            start: Self.dateKey.string(from: start), annual: annual, revision: store.ledgerRevision,
            verification: store.eastmoney.recoveryRevision, retry: retry
        )
        let result = completed == request ? self.result : nil
        let failure = completed == request ? self.failure : nil
        return List {
            Section {
                Picker("收益日历视图", selection: $annual) {
                    Text("月历").tag(false)
                    Text("年度").tag(true)
                }
                .pickerStyle(.segmented)
                periodControls

                if store.eastmoney.challengeID != nil {
                    Button("东方财富需要安全验证", systemImage: "hand.raised", action: verify)
                }
                if let result {
                    LabeledContent(annual ? "本年收益" : "本月收益") {
                        Text(amount(result.total.amount, currency: "CNY"))
                            .fixedSize(horizontal: false, vertical: true)
                            .foregroundStyle(direction(result.total.amount))
                    }
                    if result.total.hasMissingData {
                        Text("部分日期缺少历史行情或汇率，合计只包含可计算日期。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    if !result.days.contains(where: \.hasRecord) {
                        Text("这段时间没有持仓或交易记录。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                } else if failure == nil {
                    ProgressView("正在加载历史行情")
                }
                if let failure {
                    Text(failure).font(.footnote).foregroundStyle(.secondary)
                    Button("重试") { retry += 1 }
                        .disabled(completed != request)
                }
            }

            if let result {
                if annual {
                    annualRows(result)
                } else if typeSize.isAccessibilitySize {
                    ForEach(result.days.filter(\.hasRecord)) { day in
                        LabeledContent(day.date) { dayValue(day) }
                    }
                } else {
                    monthGrid(result)
                }
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("收益日历")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                RefreshIconButton(title: "刷新收益日历", refreshing: completed != request) { retry += 1 }
            }
        }
        .task(id: request) { await load(request) }
    }

    private var periodControls: some View {
        let parts = Self.calendar.dateComponents([.year, .month], from: start)
        let year = String(parts.year ?? 0)
        let period = year + "年" + (annual ? "" : "\(parts.month ?? 0)月")
        return HStack {
            Button(annual ? "上一年" : "上个月", systemImage: "chevron.left") { move(-1) }
                .labelStyle(.iconOnly)
            Spacer()
            Text(period).font(.headline)
            Spacer()
            Button(annual ? "下一年" : "下个月", systemImage: "chevron.right") { move(1) }
                .labelStyle(.iconOnly)
                .disabled(isCurrent)
        }
        .buttonStyle(.borderless)
    }

    private func move(_ count: Int) {
        if let next = Self.calendar.date(byAdding: component, value: count, to: start) {
            resultForNewPeriod()
            anchor = next
        }
    }

    @ViewBuilder
    private func annualRows(_ result: ProfitCalendarResult) -> some View {
        ForEach(result.months.filter { $0.month <= String(result.today.prefix(7)) }) { month in
            Button {
                if let date = Self.dateKey.date(from: month.month + "-01") {
                    resultForNewPeriod()
                    anchor = date
                    annual = false
                }
            } label: {
                LabeledContent(month.month) {
                    Text(month.amount == nil && month.hasMissingData == true ? "数据不足" : amount(month.amount, currency: "CNY"))
                        .fixedSize(horizontal: false, vertical: true)
                        .foregroundStyle(direction(month.amount))
                }
            }
            .buttonStyle(.plain)
        }
    }

    private func resultForNewPeriod() {
        completed = nil
        result = nil
        selectedDay = nil
        failure = nil
    }

    private func monthGrid(_ result: ProfitCalendarResult) -> some View {
        let columns = Array(repeating: GridItem(.flexible(minimum: 0), spacing: 2), count: 7)
        let offset = (Self.calendar.component(.weekday, from: start) + 5) % 7
        return Section {
            LazyVGrid(columns: columns, spacing: 5) {
                ForEach(["一", "二", "三", "四", "五", "六", "日"], id: \.self) { weekday in
                    Text(weekday).font(.footnote).foregroundStyle(.secondary)
                }
                ForEach(0..<offset, id: \.self) { _ in Color.clear.frame(height: 38) }
                ForEach(Array(result.days.enumerated()), id: \.element.id) { index, day in
                    dayCell(day, today: result.today, column: (offset + index) % 7)
                }
            }
            if let day = result.days.first(where: { $0.date == selectedDay }) {
                LabeledContent(day.date) { dayValue(day) }
            }
        }
        .listRowInsets(EdgeInsets(top: 10, leading: 8, bottom: 10, trailing: 8))
    }

    private func dayCell(_ day: ProfitCalendarResult.Day, today: String, column: Int) -> some View {
        Button {
            selectedDay = day.date
        } label: {
            VStack(spacing: 3) {
                Text(String(day.date.suffix(2))).fontWeight(day.date == today ? .bold : .regular)
                if let value = day.value {
                    dayAmount(value, column: column)
                } else if day.hasRecord {
                    Text("--").foregroundStyle(.secondary)
                }
            }
            .font(.footnote)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .top)
            .padding(.top, 3)
            .background {
                if selectedDay == day.date {
                    RoundedRectangle(cornerRadius: 6).fill(Color.accentColor.opacity(0.15))
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!day.hasRecord)
        .accessibilityLabel(day.date)
        .accessibilityValue(day.value.map { amount($0, currency: "CNY") } ?? (day.hasRecord ? "数据不足" : "无收益记录"))
    }

    private func dayAmount(_ value: Double, column: Int) -> some View {
        let number = Text(value.formatted(.number.grouping(.never).precision(.fractionLength(2))))
            .fixedSize(horizontal: true, vertical: false)
        // Overflow toward the inside of the calendar without widening the button's hit area.
        let alignment: Alignment = column == 0 ? .leading : column == 6 ? .trailing : .center
        return ViewThatFits(in: .horizontal) {
            number.frame(maxWidth: .infinity)
            number.font(.caption.width(.condensed))
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: alignment)
        .foregroundStyle(direction(value))
        .allowsHitTesting(false)
    }

    private func dayValue(_ day: ProfitCalendarResult.Day) -> some View {
        Text(day.value == nil && day.hasRecord ? "数据不足" : amount(day.value, currency: "CNY"))
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(direction(day.value))
    }

    private func load(_ request: Request) async {
        resultForNewPeriod()
        do {
            let period = ProfitCalendarPeriod(
                start: request.start, months: request.annual ? 12 : 1,
                now: Date().ISO8601Format(.init(includingFractionalSeconds: true))
            )
            let value = try await store.profitCalendar(period)
            try Task.checkCancellation()
            result = value
            completed = request
        } catch {
            if !Task.isCancelled {
                failure = error.localizedDescription
                completed = request
            }
        }
    }
}
