import SwiftUI
import UIKit
import UserNotifications

struct QuoteRefreshSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var refreshing = false
    @State private var showingSync = false
    let store: PortfolioStore

    var body: some View {
        @Bindable var store = store
        NavigationStack {
            Form {
                Section {
                    NavigationLink {
                        NotificationSettingsView()
                    } label: {
                        Label("系统通知", systemImage: "bell")
                    }
                }

                LiveActivitySettingsSection(store: store)

                Section("市场") {
                    NavigationLink("显示的指数") {
                        MarketIndexSettingsView(store: store)
                    }
                }

                Section {
                    Toggle("自动刷新行情", isOn: $store.quoteRefreshSettings.enabled)
                    Picker("自动刷新范围", selection: $store.quoteRefreshSettings.scope) {
                        ForEach(QuoteRefreshSettings.Scope.allCases, id: \.self) { scope in
                            Text(scope.title).tag(scope)
                        }
                    }
                    interval("重点关注间隔", seconds: $store.quoteRefreshSettings.prioritySeconds)
                    interval("其余股票间隔", seconds: $store.quoteRefreshSettings.regularSeconds)
                        .disabled(store.quoteRefreshSettings.scope == .priority)
                    if store.usesLocalQuoteSettings {
                        Button("使用桌面设置") { store.useDesktopQuoteSettings() }
                    }
                } header: {
                    Text("行情刷新")
                } footer: {
                    Text("自动刷新仅在应用前台和各市场交易时段运行。重点关注名单随 Gist 账本同步。")
                }

                Section {
                    Button {
                        refreshing = true
                        Task {
                            defer { refreshing = false }
                            await store.refreshManually(syncLedger: false)
                        }
                    } label: {
                        HStack {
                            Text("立即刷新全部行情")
                            if refreshing {
                                Spacer()
                                ProgressView()
                            }
                        }
                    }
                    .disabled(refreshing || store.portfolio?.stocks.isEmpty != false)
                    if let error = store.quoteError {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    Button {
                        showingSync = true
                    } label: {
                        LabeledContent("Gist 同步", value: store.configuredGist.isEmpty ? "未连接" : "已连接")
                    }
                }
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .sheet(isPresented: $showingSync) {
                SynchronizeView(store: store)
            }
        }
    }

    private func interval(_ title: String, seconds: Binding<Double>) -> some View {
        Stepper(value: seconds, in: QuoteRefreshSettings.intervalRange, step: 1) {
            LabeledContent(title, value: "\(seconds.wrappedValue.formatted(.number.precision(.fractionLength(0...2)))) 秒")
                .monospacedDigit()
        }
    }
}

struct NotificationSettingsView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var requesting = false

    private var notifications: MarketNotifications { .shared }

    var body: some View {
        Form {
            Section {
                switch notifications.authorization {
                case .authorized, .provisional, .ephemeral:
                    Label("系统通知已开启", systemImage: "bell")
                case .notDetermined:
                    Button("启用系统通知") {
                        requesting = true
                        Task {
                            defer { requesting = false }
                            await notifications.requestAuthorization()
                        }
                    }
                    .disabled(requesting)
                case .denied:
                    Button("打开 iOS 通知设置") {
                        if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                            openURL(url)
                        }
                    }
                default:
                    ProgressView("正在读取通知权限")
                }
                if let error = notifications.error {
                    Text(error).font(.footnote).foregroundStyle(.secondary)
                }
            } footer: {
                Text("提醒规则随 Gist 同步，在前台取得实时行情时判定。开启系统通知后，可在 iOS 通知中心收到触发的提醒。")
            }
        }
        .navigationTitle("系统通知")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: scenePhase) {
            if scenePhase == .active { await notifications.updateAuthorization() }
        }
    }
}

private struct MarketIndexSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Set<String>?
    @State private var saving = false
    @State private var error: String?
    let store: PortfolioStore

    private var selection: Set<String> { draft ?? Set(store.selectedMarketIndexIDs) }
    private var connected: Bool { store.isSignedInToGitHub && !store.configuredGist.isEmpty }
    private var hasSyncedSettings: Bool { store.portfolio?.marketIndexIds != nil }

    var body: some View {
        Form {
            if let catalog = store.marketIndexCatalog {
                ForEach(MarketIndexCatalog.markets, id: \.id) { market in
                    Section(market.title) {
                        ForEach(catalog.options.filter { $0.market == market.id }) { option in
                            Toggle(option.name, isOn: Binding(
                                get: { selection.contains(option.id) },
                                set: { enabled in
                                    var updated = selection
                                    if enabled { updated.insert(option.id) } else { updated.remove(option.id) }
                                    draft = updated
                                }
                            ))
                        }
                    }
                }
                .disabled(saving || !connected || !hasSyncedSettings)
            } else if let error = store.marketIndexSelectionError {
                Text(error).foregroundStyle(.secondary)
                Button("重试") { Task { await store.loadMarketIndexCatalog() } }
            } else {
                ProgressView("正在读取指数")
            }

            if !connected || !hasSyncedSettings || error != nil || saving {
                Section {
                    if saving { ProgressView("正在保存到 Gist") }
                    if let error { Text(error).foregroundStyle(.secondary) }
                    if !connected {
                        Text("请先在设置中登录 GitHub 并连接 Gist。")
                            .foregroundStyle(.secondary)
                    } else if !hasSyncedSettings {
                        if let error = store.ledgerSyncError {
                            Text(error).foregroundStyle(.secondary)
                            Button("重试同步指数设置") { Task { await store.synchronizeLedger() } }
                        } else {
                            ProgressView("正在同步指数设置")
                        }
                    }
                }
            }
        }
        .navigationTitle("显示的指数")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("保存") {
                    let selected = selection
                    saving = true
                    error = nil
                    Task {
                        defer { saving = false }
                        do {
                            try await store.saveMarketIndexSelection(selected)
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    }
                }
                .disabled(saving || !connected || !hasSyncedSettings || store.marketIndexCatalog == nil ||
                          selection == Set(store.selectedMarketIndexIDs))
            }
        }
        .task {
            await store.loadMarketIndexCatalog()
            if connected && !hasSyncedSettings { await store.synchronizeLedger() }
        }
    }
}

private struct LiveActivitySettingsSection: View {
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @State private var backgroundRefreshStatus = UIApplication.shared.backgroundRefreshStatus
    let store: PortfolioStore

    private var backgroundRefreshLabel: String {
        switch backgroundRefreshStatus {
        case .available: "已开启"
        case .denied: "已关闭"
        case .restricted: "受系统限制"
        @unknown default: "不可用"
        }
    }

    var body: some View {
        @Bindable var activity = store.liveActivity
        let stocks = store.portfolio?.stocks ?? []
        Section {
            Picker("显示内容", selection: $activity.preferences.display) {
                ForEach(MarketActivityAttributes.Display.allCases, id: \.self) { item in
                    Text(item.title).tag(item)
                }
            }
            if activity.preferences.display == .stock {
                Picker("股票", selection: stockSelection(in: stocks)) {
                    Text("请选择股票").tag(nil as String?)
                    ForEach(stocks) { stock in
                        Text("\(stock.name) · \(stock.code)").tag(Optional(stock.id))
                    }
                }
                .pickerStyle(.navigationLink)
            }

            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            } label: {
                LabeledContent("后台 App 刷新", value: backgroundRefreshLabel)
            }

            if activity.isRunning || activity.isEnding {
                Button("结束实时活动", role: .destructive) {
                    Task { await activity.stop() }
                }
                .disabled(activity.isEnding)
            } else if activity.isAvailable {
                Button("开始实时活动") { activity.start(from: store.portfolio) }
                    .disabled(!activity.canStart(from: store.portfolio))
            } else {
                Button("到 iOS 设置开启实时活动") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
            }
            if let error = activity.error {
                Text(error).font(.footnote).foregroundStyle(.secondary)
            }
        } header: {
            Text("实时活动")
        } footer: {
            Text("开启 iOS「后台 App 刷新」后，交易时段内系统唤醒见涨时会更新卡片。刷新时间由 iOS 决定。")
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            guard phase == .active else { return }
            backgroundRefreshStatus = UIApplication.shared.backgroundRefreshStatus
            activity.restore()
        }
        .onChange(of: activity.preferences) { _, _ in
            activity.publish(from: store.portfolio)
        }
    }

    private func stockSelection(in stocks: [Portfolio.Stock]) -> Binding<String?> {
        Binding {
            let selected = store.liveActivity.preferences.quoteId
            return stocks.contains(where: { $0.id == selected }) ? selected : nil
        } set: { newValue in
            store.liveActivity.preferences.quoteId = newValue
        }
    }
}
