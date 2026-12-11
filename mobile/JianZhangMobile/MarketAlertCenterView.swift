import SwiftUI
import UIKit
import UserNotifications

struct MarketAlertCenterView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var page = Page.rules
    @State private var requesting = false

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

    var body: some View {
        List {
            pageTabs
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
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
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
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
        let history = store.alertHistory.filter { quoteId == nil || quoteId == $0.quoteId }
        return Section {
            if history.isEmpty {
                Text("暂无通知记录").foregroundStyle(.secondary)
            }
            ForEach(history) { event in
                if let openStock {
                    Button { openStock(event.quoteId) } label: { eventRow(event) }
                        .buttonStyle(.plain)
                } else {
                    eventRow(event)
                }
            }
        }
    }

    private func eventRow(_ event: MarketAlertEvent) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(event.title).font(.body.weight(.semibold))
            Text(event.body)
            Text(timestamp(event.triggeredAt))
                .font(.footnote)
                .foregroundStyle(.secondary)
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
