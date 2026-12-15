import SwiftUI
import UIKit
import UserNotifications

struct MarketAlertCenterView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var page = Page.rules
    @State private var requesting = false
    @State private var confirmingClear = false
    @State private var historyError: String?
    @State private var editingRules = false

    let store: PortfolioStore
    var quoteId: String? = nil
    var openStock: ((String) -> Void)? = nil

    private enum Page: String, CaseIterable {
        case rules = "提醒规则"
        case history = "通知记录"
    }

    private var notifications: MarketNotifications { .shared }

    private var title: String {
        guard let quoteId, let stock = store.portfolio?.stocks.first(where: { $0.id == quoteId }) else {
            return "提醒与通知"
        }
        return "\(stock.name) · 提醒"
    }

    private var history: [MarketAlertEvent] {
        store.alertHistory.filter { quoteId == nil || $0.quoteId == quoteId }
    }

    var body: some View {
        List {
            if page == .rules {
                ruleSections
            } else {
                historySection
            }

            if quoteId == nil {
                Section {
                    switch notifications.authorization {
                    case .authorized, .provisional, .ephemeral:
                        Label("系统通知已开启", systemImage: "bell")
                    case .notDetermined:
                        Button("启用系统通知") { authorize() }
                            .disabled(requesting)
                    case .denied:
                        Button("打开 iOS 通知设置") {
                            guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
                            openURL(url)
                        }
                    default:
                        ProgressView().accessibilityLabel("读取通知权限")
                    }
                    if let error = notifications.error {
                        Text(error).font(.footnote).foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("提醒规则随 Gist 同步，在前台取得实时行情时判定。")
                }
            }
        }
        .listStyle(.insetGrouped)
        .contentMargins(.top, 0, for: .scrollContent)
        .safeAreaInset(edge: .top, spacing: 0) {
            pageTabs
                .background(Color(uiColor: .systemGroupedBackground))
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if page == .rules && store.portfolio?.stocks.isEmpty == false {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("编辑提醒规则", systemImage: "square.and.pencil") { editingRules = true }
                }
            }
            if page == .history && !history.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("清除通知记录", systemImage: "trash") { confirmingClear = true }
                }
            }
        }
        .sheet(isPresented: $editingRules) {
            NavigationStack {
                StockAlertSettingsView(store: store, quoteId: quoteId)
            }
        }
        .confirmationDialog(quoteId == nil ? "清除全部通知记录？" : "清除这只股票的通知记录？",
                            isPresented: $confirmingClear, titleVisibility: .visible) {
            Button("清除通知记录", role: .destructive) { clearHistory() }
            Button("取消", role: .cancel) {}
        }
        .task(id: scenePhase) {
            if scenePhase == .active { await notifications.updateAuthorization() }
        }
    }

    private var pageTabs: some View {
        HStack(spacing: 0) {
            ForEach(Page.allCases, id: \.self) { item in
                let selected = page == item
                Button {
                    page = item
                } label: {
                    Text(item.rawValue)
                        .font(.subheadline.weight(selected ? .semibold : .regular))
                        .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .overlay(alignment: .bottom) {
                            if selected {
                                Capsule()
                                    .fill(Color.accentColor)
                                    .frame(width: 22, height: 2)
                                    .accessibilityHidden(true)
                            }
                        }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? [.isSelected] : [])
            }
        }
    }

    @ViewBuilder
    private var ruleSections: some View {
        let rules = store.portfolio?.alertRules ?? []
        let byStock = Dictionary(grouping: rules, by: \.quoteId)
        let stocks = (store.portfolio?.stocks ?? []).filter {
            (quoteId == nil || quoteId == $0.id) && byStock[$0.id] != nil
        }
        if stocks.isEmpty {
            Text("暂无提醒规则").foregroundStyle(.secondary)
        }
        ForEach(stocks) { stock in
            Section {
                ForEach(byStock[stock.id] ?? []) { rule in
                    LabeledContent {
                        VStack(alignment: .trailing, spacing: 3) {
                            Text(rule.status.title)
                                .foregroundStyle(statusColor(rule.status))
                            if let triggeredAt = rule.triggeredAt {
                                Text(timestamp(triggeredAt))
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .font(.footnote)
                    } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(rule.title)
                            Text(rule.detail)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            } header: {
                Text(stock.name + " " + stock.code)
            }
        }
    }

    private var historySection: some View {
        Section {
            if history.isEmpty {
                Text("暂无通知记录").foregroundStyle(.secondary)
            }
            if let historyError {
                Text(historyError).font(.footnote).foregroundStyle(.secondary)
            }
            ForEach(history) { event in
                Button { read(event) } label: { eventRow(event) }
                    .buttonStyle(.plain)
                    .accessibilityValue(event.isRead ? "已读" : "未读")
            }
        }
    }

    private func eventRow(_ event: MarketAlertEvent) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(event.title)
                    .font(.body.weight(event.isRead ? .regular : .semibold))
                    .foregroundStyle(event.isRead ? Color.secondary : Color.primary)
                if !event.isRead {
                    Circle()
                        .fill(Color.accentColor)
                        .frame(width: 6, height: 6)
                        .accessibilityHidden(true)
                }
            }
            Text(event.body)
            Text(timestamp(event.triggeredAt))
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func read(_ event: MarketAlertEvent) {
        Task {
            do {
                if !event.isRead { try await store.markAlertRead(event.id) }
                historyError = nil
                openStock?(event.quoteId)
            } catch {
                historyError = "无法更新通知记录。\(error.localizedDescription)"
            }
        }
    }

    private func clearHistory() {
        Task {
            do {
                try await store.clearAlertHistory(quoteId: quoteId)
                historyError = nil
            } catch {
                historyError = "无法清除通知记录。\(error.localizedDescription)"
            }
        }
    }

    private func statusColor(_ status: MarketAlertRule.Status) -> Color {
        switch status {
        case .triggered: .orange
        case .profit: .red
        case .loss: .green
        default: .secondary
        }
    }

    private func authorize() {
        requesting = true
        Task {
            defer { requesting = false }
            await notifications.requestAuthorization()
        }
    }
}

private struct StockAlertSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var selectedStock: String?
    @State private var showingSync = false
    let store: PortfolioStore
    let quoteId: String?

    init(store: PortfolioStore, quoteId: String?) {
        self.store = store
        self.quoteId = quoteId
        _selectedStock = State(initialValue: quoteId ?? store.portfolio?.stocks.first?.id)
    }

    var body: some View {
        let stocks = store.portfolio?.stocks ?? []
        let stock = stocks.first { $0.id == selectedStock }

        Form {
            if quoteId == nil {
                Picker("股票", selection: $selectedStock) {
                    ForEach(stocks) { stock in
                        Text(stock.name + " · " + stock.code).tag(Optional(stock.id))
                    }
                }
            }
            if let stock {
                Section("价格与收益提醒") {
                    ForEach(stock.alertConditions ?? []) { condition in
                        NavigationLink {
                            AlertConditionEditor(store: store, stock: stock, condition: condition)
                        } label: {
                            LabeledContent(condition.metric.title,
                                           value: condition.enabled ? condition.comparison.title + " " + target(condition, stock)
                                               : "已停用")
                        }
                    }
                    NavigationLink {
                        AlertConditionEditor(store: store, stock: stock, condition: nil)
                    } label: {
                        Label("添加条件", systemImage: "plus")
                    }
                }

                if stock.hasPosition || stock.stopLossRule != nil {
                    Section("止损") {
                        NavigationLink {
                            AlertStopLossEditor(store: store, stock: stock)
                        } label: {
                            if let stop = stock.stopLossRule {
                                LabeledContent(stop.mode.title, value: percent(stop.percent))
                            } else {
                                Text("设置止损")
                            }
                        }
                    }
                }

                let batches = stock.tBatches.filter { $0.alertSettings != nil }
                if !batches.isEmpty {
                    Section("T 仓提醒") {
                        ForEach(batches) { batch in
                            if let settings = batch.alertSettings {
                                NavigationLink {
                                    AlertBatchEditor(store: store, stock: stock, batch: batch, settings: settings)
                                } label: {
                                    Text(batch.title)
                                }
                            }
                        }
                    }
                }
            } else {
                Text("请选择自选股票").foregroundStyle(.secondary)
            }
            if hasPendingAlertEdits {
                Section {
                    Button("同步设置", systemImage: "arrow.triangle.2.circlepath") { showingSync = true }
                } footer: {
                    Text("提醒变更已在手机生效。上传账本变更后，可在桌面端从 Gist 恢复。")
                }
            }
        }
        .navigationTitle(quoteId == nil ? "编辑提醒规则" : stock?.name ?? "编辑提醒规则")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("关闭") { dismiss() }
            }
        }
        .sheet(isPresented: $showingSync) { SynchronizeView(store: store) }
    }

    private var hasPendingAlertEdits: Bool {
        store.pendingTrades.contains { entry in
            if case .alertEdit = entry { return true }
            return false
        }
    }

    private func target(_ condition: AlertCondition, _ stock: Portfolio.Stock) -> String {
        condition.metric == .price
            ? quotePrice(condition.target, currency: stock.quote?.currency ?? stock.position?.currency ?? "CNY")
            : percent(condition.target)
    }
}

private struct AlertConditionEditor: View {
    let store: PortfolioStore
    let stock: Portfolio.Stock
    let condition: AlertCondition?
    let conditionId: String
    @State private var metric: AlertCondition.Metric
    @State private var comparison: AlertCondition.Comparison
    @State private var target: String
    @State private var enabled: Bool

    init(store: PortfolioStore, stock: Portfolio.Stock, condition: AlertCondition?) {
        self.store = store
        self.stock = stock
        self.condition = condition
        self.conditionId = condition?.id ?? UUID().uuidString.lowercased()
        _metric = State(initialValue: condition?.metric ?? .price)
        _comparison = State(initialValue: condition?.comparison ?? .gte)
        _target = State(initialValue: (condition?.target ?? stock.quote?.latest).map { String($0) } ?? "")
        _enabled = State(initialValue: condition?.enabled ?? true)
    }

    var body: some View {
        let value = alertNumber(target).flatMap { metric == .price && $0 <= 0 ? nil : $0 }
        let change = value.map {
            MobileAlertEdit.Change(kind: .condition, beforeCondition: condition, condition: AlertCondition(
                id: conditionId, metric: metric, comparison: comparison,
                target: $0, enabled: enabled
            ))
        }
        let removal = condition.map { MobileAlertEdit.Change(kind: .condition, beforeCondition: $0) }

        AlertEditForm(store: store, quoteId: stock.id, title: condition == nil ? "添加提醒条件" : "编辑提醒条件",
                      change: change, removal: removal) {
            Picker("指标", selection: $metric) {
                ForEach(AlertCondition.Metric.allCases.filter {
                    $0 != .profitPercent || stock.profitAlertSupported == true || condition?.metric == .profitPercent
                }, id: \.self) { option in
                    Text(option.title).tag(option)
                }
            }
            Picker("比较方式", selection: $comparison) {
                ForEach(AlertCondition.Comparison.allCases, id: \.self) { option in
                    Text(option.title).tag(option)
                }
            }
            TextField(metric == .price ? "目标价格" : "目标百分比 (%)", text: $target)
                .keyboardType(metric == .price ? .decimalPad : .numbersAndPunctuation)
            Toggle("启用提醒", isOn: $enabled)
        }
        .onChange(of: metric) { _, next in
            let number = switch next {
            case .price: stock.quote?.latest
            case .changePercent: stock.quote?.changePercent
            case .profitPercent: stock.metrics?.profitPercent
            }
            target = number.map { String($0) } ?? ""
        }
    }
}

private struct AlertStopLossEditor: View {
    let store: PortfolioStore
    let stock: Portfolio.Stock
    @State private var mode: AlertStopLossRule.Mode
    @State private var percent: String

    init(store: PortfolioStore, stock: Portfolio.Stock) {
        self.store = store
        self.stock = stock
        _mode = State(initialValue: stock.stopLossRule?.mode ?? .fixedCost)
        _percent = State(initialValue: String(stock.stopLossRule?.percent ?? 5))
    }

    var body: some View {
        let change = alertNumber(percent).flatMap { value -> MobileAlertEdit.Change? in
            guard stock.hasPosition, value > 0, value < 100 else { return nil }
            return MobileAlertEdit.Change(kind: .stopLoss, beforeStopLoss: stock.stopLossRule,
                                          stopLoss: .init(mode: mode, percent: value))
        }
        let removal = stock.stopLossRule.map { MobileAlertEdit.Change(kind: .stopLoss, beforeStopLoss: $0) }

        AlertEditForm(store: store, quoteId: stock.id, title: "止损规则", change: change, removal: removal) {
            if stock.hasPosition {
                Picker("止损方式", selection: $mode) {
                    ForEach(AlertStopLossRule.Mode.allCases, id: \.self) { option in
                        Text(option.title).tag(option)
                    }
                }
                TextField("止损比例 (%)", text: $percent)
                    .keyboardType(.decimalPad)
                if let rule = stock.stopLossRule, rule.mode == mode {
                    LabeledContent("账本基准价", value: quotePrice(rule.referencePrice, currency: stock.position?.currency))
                }
            }
        }
    }
}

private struct AlertBatchEditor: View {
    let store: PortfolioStore
    let stock: Portfolio.Stock
    let batch: Portfolio.TBatch
    let settings: BatchAlertSettings
    @State private var priceEnabled: Bool
    @State private var floatingEnabled: Bool
    @State private var threshold: String
    @State private var buy: [String]
    @State private var sell: [String]

    init(store: PortfolioStore, stock: Portfolio.Stock, batch: Portfolio.TBatch, settings: BatchAlertSettings) {
        self.store = store
        self.stock = stock
        self.batch = batch
        self.settings = settings
        _priceEnabled = State(initialValue: settings.priceEnabled)
        _floatingEnabled = State(initialValue: settings.floatingEnabled)
        _threshold = State(initialValue: String(settings.floatingThreshold))
        _buy = State(initialValue: settings.buyTargets.map { String($0) })
        _sell = State(initialValue: settings.sellTargets.map { String($0) })
    }

    private var change: MobileAlertEdit.Change? {
        let buys = buy.compactMap(alertNumber)
        let sells = sell.compactMap(alertNumber)
        guard let threshold = alertNumber(threshold), threshold >= 1, buys.count == buy.count,
              sells.count == sell.count, (buys + sells).allSatisfy({ $0 >= 0 }) else { return nil }
        let next = BatchAlertSettings(priceEnabled: priceEnabled, floatingEnabled: floatingEnabled,
                                      floatingThreshold: threshold, buyTargets: buys, sellTargets: sells)
        guard next != settings else { return nil }
        return .init(kind: .batch, batchId: batch.id, beforeBatch: settings, batch: next)
    }

    var body: some View {
        AlertEditForm(store: store, quoteId: stock.id, title: batch.title + " · 提醒", change: change) {
            Section("浮动盈亏") {
                Toggle("启用浮动盈亏提醒", isOn: $floatingEnabled)
                TextField("盈亏阈值 (\(batch.currency))", text: $threshold).keyboardType(.decimalPad)
            }
            Section("价格提醒") {
                Toggle("启用五档价格提醒", isOn: $priceEnabled)
            }
            if !buy.isEmpty {
                Section("买入目标幅度 (%)") {
                    levels($buy)
                }
            }
            if !sell.isEmpty {
                Section("卖出目标幅度 (%)") {
                    levels($sell)
                }
            }
        }
    }

    private func levels(_ values: Binding<[String]>) -> some View {
        ForEach(values.wrappedValue.indices, id: \.self) { index in
            LabeledContent("第 \(index + 1) 档") {
                TextField("目标幅度", text: values[index])
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.trailing)
                    .accessibilityLabel("第 \(index + 1) 档目标幅度")
            }
        }
    }
}

private struct AlertEditForm<Content: View>: View {
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var confirmingRemoval = false
    @State private var error: String?
    let store: PortfolioStore
    let quoteId: String
    let title: String
    let change: MobileAlertEdit.Change?
    var removal: MobileAlertEdit.Change?
    @ViewBuilder let content: () -> Content

    var body: some View {
        Form {
            content()
            if let error { Text(error).foregroundStyle(.secondary) }
            if removal != nil {
                Button("删除规则", role: .destructive) { confirmingRemoval = true }
            }
        }
        .disabled(saving)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("保存") { if let change { save(change) } }
                    .disabled(saving || change == nil)
            }
        }
        .confirmationDialog("删除这条提醒规则？", isPresented: $confirmingRemoval, titleVisibility: .visible) {
            if let removal {
                Button("删除规则", role: .destructive) { save(removal) }
            }
            Button("取消", role: .cancel) {}
        }
    }

    private func save(_ change: MobileAlertEdit.Change) {
        guard !saving else { return }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await store.saveAlertEdit(.init(quoteId: quoteId, change: change))
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

private func alertNumber(_ text: String) -> Double? {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: Locale.current.decimalSeparator ?? ".", with: ".")
    return Double(value).flatMap { $0.isFinite ? $0 : nil }
}
