import SwiftUI
import UIKit

private let headerControlCornerRadius: CGFloat = 10

struct PortfolioView: View {
    @Environment(\.scenePhase) private var scenePhase
    @ScaledMetric(relativeTo: .footnote) private var ledgerIconSpacing: CGFloat = 6.5
    @State private var selectedTab = Tab.holdings
    @State private var paths: [Tab: [Route]] = [:]
    @State private var priorityOnly = false
    @State private var watchlistQuery = ""
    @FocusState private var watchlistSearchFocused: Bool
    @State private var watchlistChangeError: String?
    @State private var requestingQuotes = false
    @State private var requestingIndices = false
    @State private var presentedSheet: SettingsSheet?
    @State private var lastPresentedVerification: UUID?
    @State private var pendingActivityQuoteId: String?
    let store: PortfolioStore

    private static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
    private static let stockListBackground = Color(uiColor: .secondarySystemGroupedBackground)

    private enum SettingsSheet: String, Identifiable {
        case settings, sync, alerts, eastmoneyVerification
        var id: String { rawValue }
    }

    private enum Tab: Hashable {
        case market, watchlist, holdings, trading, search
    }

    enum Route: Hashable {
        case fullMarketOverview
        case research(ResearchPage)
        case portfolioLedger
        case profitCalendar
        case detail(String)
        case preview(StockSearchResult)
        case alerts(String)
        case tPosition(String)
    }

    private struct ScheduleID: Equatable {
        let phase: ScenePhase
        let settings: QuoteRefreshSettings?
    }

    private var showsMarketIndices: Bool {
        selectedTab == .market && scenePhase == .active && (paths[.market]?.isEmpty ?? true)
    }

    private var scheduleID: ScheduleID {
        let showsPortfolio: Bool
        switch paths[selectedTab]?.last {
        case nil, .some(.detail), .some(.alerts), .some(.tPosition):
            showsPortfolio = true
        default:
            showsPortfolio = false
        }
        return ScheduleID(
            phase: scenePhase,
            settings: showsPortfolio && store.portfolio?.stocks.isEmpty == false
                ? store.quoteRefreshSettings : nil
        )
    }

    var body: some View {
        let schedule = scheduleID
        TabView(selection: $selectedTab) {
            tab(.market, title: "市场", icon: "chart.line.uptrend.xyaxis") {
                MarketOverviewView(store: store, active: showsMarketIndices)
                    .toolbar {
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            marketRefreshButton
                            settingsButton
                        }
                    }
            }

            tab(.watchlist, title: "自选", icon: "star") {
                watchlist
                    .navigationTitle("自选")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            alertsButton
                            refreshButton
                            settingsButton
                        }
                    }
            }

            tab(.holdings, title: "持仓", icon: "chart.pie.fill") {
                HoldingsOverviewView(store: store, connectLedger: connectLedger,
                                     openStockRoute: { open($0, in: .holdings) }) {
                    overview
                }
                .toolbar {
                    ToolbarItem(placement: .principal) {
                        appTitle
                    }
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        alertsButton
                        refreshButton
                        settingsButton
                    }
                }
            }

            tab(.trading, title: "交易", icon: "arrow.left.arrow.right") {
                TradingOverviewView(store: store, connectLedger: connectLedger)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) { settingsButton }
                    }
            }

            tab(.search, title: "搜索", icon: "magnifyingglass") {
                StockSearchView(store: store, active: selectedTab == .search,
                                onAdded: openAddedStock, connectLedger: connectLedger,
                                verify: presentVerification)
            }
        }
        .onOpenURL(perform: openLiveActivity)
        .onChange(of: MarketNotifications.shared.pendingAlert, initial: true) { _, _ in
            openPendingStock()
        }
        .onChange(of: store.portfolio != nil) { _, _ in
            openPendingStock()
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            store.liveActivity.restore()
            await store.openLedger()
        }
        .task(id: schedule) {
            guard schedule.phase == .active, let settings = schedule.settings else { return }
            await store.runAutomaticQuotes(settings)
        }
        .sheet(item: $presentedSheet, onDismiss: presentPendingVerification) { sheet in
            switch sheet {
            case .settings:
                QuoteRefreshSettingsView(store: store)
            case .sync:
                SynchronizeView(store: store)
            case .eastmoneyVerification:
                EastmoneyVerificationView(verification: store.eastmoney)
            case .alerts:
                NavigationStack {
                    MarketAlertCenterView(store: store, openStock: showStock)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("关闭") { presentedSheet = nil }
                            }
                        }
                }
            }
        }
        .onChange(of: scenePhase, initial: true) { _, _ in
            presentPendingVerification()
        }
        .onChange(of: store.eastmoney.challengeID) { _, _ in
            presentPendingVerification()
        }
        .onChange(of: store.eastmoney.recoveryRevision) { _, _ in
            Task {
                if showsMarketIndices { await store.refreshMarketIndices(automatic: true) }
                await store.refreshManually(syncLedger: false)
            }
        }
    }

    private func tab<Content: View>(_ tab: Tab, title: String, icon: String,
                                    @ViewBuilder content: () -> Content) -> some View {
        NavigationStack(path: Binding(
            get: { paths[tab] ?? [] },
            set: { paths[tab] = $0 }
        )) {
            content()
                .navigationDestination(for: Route.self, destination: destination)
        }
        .tabItem { Label(title, systemImage: icon) }
        .tag(tab)
    }

    private var appTitle: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text("见涨").font(.headline).accessibilityAddTraits(.isHeader)
            if let version = Self.version {
                Text("v\(version)")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .accessibilityLabel("版本 \(version)")
            }
        }
        .lineLimit(1)
    }

    private var settingsButton: some View {
        let syncing = store.syncingGist
        return Button {
            presentedSheet = .settings
        } label: {
            Image(systemName: "gearshape")
                .modifier(ToolbarIconRotation(active: syncing))
                .contentShape(Rectangle())
        }
        .accessibilityLabel("设置")
        .accessibilityValue(syncing ? "正在同步 Gist" : "")
    }

    private var alertsButton: some View {
        let unread = store.unreadAlertCount
        return Button {
            presentedSheet = .alerts
        } label: {
            Image(systemName: "bell")
                .overlay(alignment: .topTrailing) {
                    if unread > 0 {
                        Text(unread.formatted())
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(.red, in: Capsule())
                            .fixedSize()
                            .offset(x: 8, y: -6)
                            .accessibilityHidden(true)
                    }
                }
        }
        .accessibilityLabel("提醒与通知")
        .accessibilityValue(unread == 0 ? "" : "\(unread) 条未读通知")
    }

    private var refreshButton: some View {
        let refreshing = requestingQuotes || store.refreshingPortfolioQuotes
        return RefreshIconButton(title: "刷新行情", refreshing: refreshing,
                                 available: store.portfolio?.stocks.isEmpty == false) {
            guard !requestingQuotes else { return }
            requestingQuotes = true
            Task {
                defer { requestingQuotes = false }
                await store.refreshManually(syncLedger: false)
            }
        }
    }

    private var marketRefreshButton: some View {
        let refreshing = requestingIndices || store.refreshingMarketQuotes
        return RefreshIconButton(title: "刷新指数", refreshing: refreshing) {
            guard !requestingIndices else { return }
            requestingIndices = true
            Task {
                defer { requestingIndices = false }
                await store.refreshMarketIndices(automatic: false)
            }
        }
    }

    private var watchlist: some View {
        let query = watchlistQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        return List {
            if let portfolio = store.portfolio {
                Section {
                    let stocks = query.isEmpty
                        ? (priorityOnly ? portfolio.stocks.filter(\.isPriority) : portfolio.stocks)
                        : portfolio.stocks.filter { stock in
                            stock.name.localizedStandardContains(query) || stock.code.localizedStandardContains(query)
                                || stock.id.localizedStandardContains(query)
                        }
                    let alerts = portfolio.triggeredAlertDirections
                    if stocks.isEmpty {
                        if !query.isEmpty {
                            ContentUnavailableView.search(text: query)
                                .listRowBackground(Self.stockListBackground)
                        } else if priorityOnly {
                            ContentUnavailableView("暂无重点关注", systemImage: "star")
                                .listRowBackground(Self.stockListBackground)
                        } else {
                            ContentUnavailableView {
                                Label("暂无自选股票", systemImage: "star")
                            } actions: {
                                Button("搜索股票") { selectedTab = .search }
                            }
                            .listRowBackground(Self.stockListBackground)
                        }
                    }
                    ForEach(stocks) { stock in
                        stockLink(stock, alerts: alerts[stock.id] ?? [])
                    }
                    .onMove { offsets, destination in
                        moveWatchlistStocks(stocks, from: offsets, to: destination)
                    }
                }
                .listSectionSeparator(.hidden, edges: .top)
            } else {
                PortfolioLedgerPrompt(store: store, connect: connectLedger)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color(uiColor: .systemGroupedBackground))
        .contentMargins(.horizontal, 0, for: .scrollContent)
        .contentMargins(.top, 0, for: .scrollContent)
        .environment(\.defaultMinListRowHeight, 44)
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await store.refreshManually(syncLedger: true) }
        .safeAreaInset(edge: .top, spacing: 0) {
            if store.portfolio != nil {
                VStack(spacing: 4) {
                    watchlistSearchField

                    if query.isEmpty {
                        watchlistGroupTabs
                    }

                    if let watchlistChangeError {
                        Text(watchlistChangeError).font(.footnote).foregroundStyle(.secondary)
                    } else if store.hasPendingWatchlistOrder {
                        HStack {
                            Text(store.synchronizingLedger ? "正在同步自选顺序" : "自选顺序待同步")
                                .foregroundStyle(.secondary)
                            Spacer()
                            if !store.synchronizingLedger {
                                Button("重试") { Task { await store.synchronizeLedger() } }
                            }
                        }
                        .font(.footnote)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .background(Self.stockListBackground)
            }
        }
    }

    private var watchlistSearchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField("搜索全部自选", text: $watchlistQuery)
                .focused($watchlistSearchFocused)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .onSubmit { watchlistSearchFocused = false }
            if !watchlistQuery.isEmpty {
                Button {
                    watchlistQuery = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                        .frame(minWidth: 36, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("清除搜索")
            }
        }
        .font(.body)
        .padding(.horizontal, 10)
        .frame(minHeight: 44)
        .background(Color(uiColor: .tertiarySystemFill),
                    in: RoundedRectangle(cornerRadius: headerControlCornerRadius))
    }

    private var watchlistGroupTabs: some View {
        RoundedGroupTabs(title: "自选范围", options: [false, true], selection: $priorityOnly) { priority in
            priority ? "重点关注" : "全部自选"
        }
    }

    private func moveWatchlistStocks(_ stocks: [Portfolio.Stock], from offsets: IndexSet, to destination: Int) {
        var order = stocks.map(\.id)
        order.move(fromOffsets: offsets, toOffset: destination)
        Task {
            do {
                try await store.saveWatchlistOrder(order)
                watchlistChangeError = nil
                if store.hasPendingWatchlistOrder { await store.synchronizeLedger() }
            } catch {
                if !Task.isCancelled { watchlistChangeError = "无法保存自选顺序。\(error.localizedDescription)" }
            }
        }
    }

    @ViewBuilder
    private func destination(_ route: Route) -> some View {
        switch route {
        case .fullMarketOverview:
            FullMarketOverviewView(store: store, verify: presentVerification)
        case .research(let page):
            DesktopResearchView(store: store, page: page)
        case .portfolioLedger:
            PortfolioLedgerOverviewView(store: store)
        case .profitCalendar:
            PortfolioProfitCalendarView(store: store, verify: presentVerification)
        case .preview(let result):
            StockSearchPreview(store: store, result: result)
        case .detail(let id):
            stockDestination(id) { StockDetailView(stock: $0, store: store) }
        case .alerts(let id):
            stockDestination(id) { MarketAlertCenterView(store: store, quoteId: $0.id) }
        case .tPosition(let id):
            stockDestination(id) { StockDetailView(stock: $0, store: store, page: .tPosition) }
        }
    }

    @ViewBuilder
    private func stockDestination<Content: View>(
        _ quoteId: String, @ViewBuilder content: (Portfolio.Stock) -> Content
    ) -> some View {
        if let stock = store.portfolio?.stocks.first(where: { $0.id == quoteId }) {
            content(stock)
        } else {
            ContentUnavailableView("股票已移出自选", systemImage: "chart.line.uptrend.xyaxis")
        }
    }

    private func stockLink(_ stock: Portfolio.Stock, alerts: Set<MarketAlertRule.Direction>) -> some View {
        let change = stock.position == nil ? nil : stock.quote?.priceChange ?? stock.quote?.changePercent
        let tint = change.flatMap { $0 == 0 ? nil : direction($0) }

        return NavigationLink(value: Route.detail(stock.id)) {
            StockRow(stock: stock)
        }
        .listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
        .listRowBackground(StockRowBackground(tint: tint, alerts: alerts))
        .accessibilityHint(alerts.isEmpty ? "" : "有已触发的提醒")
        .swipeActions(edge: .leading, allowsFullSwipe: false) {
            if !stock.hasPosition {
                Button {
                    Task {
                        do {
                            try await store.setWatchlistPriority(stock.id, isPriority: !stock.isPriority)
                            watchlistChangeError = nil
                        } catch {
                            if !Task.isCancelled {
                                watchlistChangeError = "无法保存重点关注设置。\(error.localizedDescription)"
                            }
                        }
                    }
                } label: {
                    Image(systemName: stock.isPriority ? "star.fill" : "star")
                }
                .accessibilityLabel(stock.isPriority ? "取消重点关注" : "设为重点关注")
                .tint(.orange)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            StockSwipeActions(stockID: stock.id) { open($0, in: .watchlist) }
        }
    }

    private func open(_ route: Route, in tab: Tab) {
        paths[tab, default: []].append(route)
    }

    private func connectLedger() {
        presentedSheet = .sync
    }

    private func openAddedStock() {
        priorityOnly = false
        paths[.watchlist] = []
        selectedTab = .watchlist
        Task { await store.refreshManually(syncLedger: false) }
    }

    private func presentVerification() {
        guard let id = store.eastmoney.challengeID else { return }
        lastPresentedVerification = id
        presentedSheet = .eastmoneyVerification
    }

    private func presentPendingVerification() {
        guard scenePhase == .active, presentedSheet == nil, let id = store.eastmoney.challengeID,
              id != lastPresentedVerification else { return }
        presentVerification()
    }

    private func openLiveActivity(_ url: URL) {
        guard url.scheme == "jianzhang-mobile", url.host == "live" else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        if let quoteId = items?.first(where: { $0.name == "stock" })?.value, !quoteId.isEmpty {
            pendingActivityQuoteId = quoteId
            openPendingStock()
        } else {
            pendingActivityQuoteId = nil
            presentedSheet = nil
            selectedTab = .holdings
            paths[.holdings] = []
        }
    }

    private func openPendingStock() {
        let alert = MarketNotifications.shared.pendingAlert
        guard store.portfolio != nil, let quoteId = pendingActivityQuoteId ?? alert?.quoteId else { return }
        pendingActivityQuoteId = nil
        MarketNotifications.shared.pendingAlert = nil
        if let alert, alert.quoteId == quoteId {
            Task { try? await store.markAlertRead(alert.eventId) }
        }
        showStock(quoteId)
    }

    private func showStock(_ quoteId: String) {
        presentedSheet = nil
        selectedTab = .watchlist
        paths[.watchlist] = [.detail(quoteId)]
    }

    private var overview: some View {
        VStack(alignment: .leading, spacing: 6) {
            let summary = store.portfolio?.summary
            if summary != nil || store.ledgerStatus == .loading {
                HStack(spacing: 8) {
                    ProfitLabel(title: "今日总收益", value: summary?.todayProfit,
                                percentage: summary?.todayProfitPercent)
                    ProfitLabel(title: "持仓收益", value: summary?.totalProfit,
                                percentage: summary?.profitPercent)
                }
                .redacted(reason: summary == nil ? .placeholder : [])
                .accessibilityHidden(summary == nil)
            }
            if summary != nil { syncStatus }
        }
    }

    private var syncStatus: some View {
        VStack(alignment: .leading, spacing: 3) {
            if let portfolio = store.portfolio {
                HStack(spacing: ledgerIconSpacing) {
                    Image(systemName: "clock")
                        .accessibilityHidden(true)
                    Text("账本更新 \(timestamp(portfolio.exportedAt))")
                        .monospacedDigit()
                }
                .accessibilityElement(children: .combine)
                if portfolio.summary.unconvertedPositionCount > 0 {
                    Text("\(portfolio.summary.unconvertedPositionCount) 只持仓缺少计价数据")
                }
            }
            if !store.pendingTrades.isEmpty {
                Button("待同步账本变更 \(store.pendingTrades.count) 项") {
                    presentedSheet = .sync
                }
                .buttonStyle(.borderless)
            }
            if store.eastmoney.challengeID != nil {
                Button(action: presentVerification) {
                    Label("东方财富需要安全验证", systemImage: "hand.raised")
                }
                .buttonStyle(.borderless)
            }
            if let error = store.error {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: "exclamationmark.circle")
                        .foregroundStyle(.orange)
                        .accessibilityHidden(true)
                    Text(error)
                }
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 4)
    }

}

struct PortfolioLedgerPrompt: View {
    let store: PortfolioStore
    let connect: () -> Void

    var body: some View {
        switch store.ledgerStatus {
        case .loading:
            LedgerLoadingView(stage: store.ledgerReadStage)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
        case .unconfigured:
            ContentUnavailableView {
                Label("同步见涨账本", systemImage: "chart.line.uptrend.xyaxis")
            } description: {
                Text("使用桌面端的 Gist 地址和同步密码，导入持仓和自选。")
            } actions: {
                Button("连接 Gist", action: connect).buttonStyle(.borderedProminent)
            }
        case .failed(let message):
            ContentUnavailableView {
                Label("账本读取失败", systemImage: "exclamationmark.circle")
            } description: {
                Text(message)
            } actions: {
                Button("重试") { Task { await store.openLedger() } }
                    .buttonStyle(.borderedProminent)
                Button("同步设置", action: connect).buttonStyle(.borderless)
            }
        case .ready:
            EmptyView()
        }
    }
}

private struct LedgerLoadingView: View {
    let stage: LedgerReadStage?
    @State private var showProgress = false

    var body: some View {
        ProgressView(stage?.rawValue ?? "正在读取账本…")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
            .opacity(showProgress ? 1 : 0)
            .accessibilityHidden(!showProgress)
            .task {
                // Only delay the indicator, never the ledger itself.
                try? await Task.sleep(for: .milliseconds(300))
                if !Task.isCancelled { showProgress = true }
            }
    }
}

struct StockSwipeActions: View {
    let stockID: String
    let open: (PortfolioView.Route) -> Void

    var body: some View {
        Group {
            Button {
                open(.alerts(stockID))
            } label: {
                Image(uiImage: StockActionIcons.reminder)
            }
            .accessibilityLabel("提醒")
            .tint(.orange)

            Button {
                open(.tPosition(stockID))
            } label: {
                Image(uiImage: StockActionIcons.tPosition)
            }
            .accessibilityLabel("T 仓管理")
            .tint(.blue)
        }
    }
}

@MainActor
enum StockActionIcons {
    private static let size = CGSize(width: 24, height: 24)

    static let reminder = render {
        let configuration = UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold)
        if let bell = UIImage(systemName: "bell", withConfiguration: configuration) {
            bell.draw(at: centeredOrigin(for: bell.size))
        }
    }

    static let tPosition = render {
        let glyph = "T" as NSString
        let font = UIFont.systemFont(ofSize: 22, weight: .semibold)
        let attributes: [NSAttributedString.Key: Any] = [.font: font]
        var origin = centeredOrigin(for: glyph.size(withAttributes: attributes))
        origin.y = (size.height + font.capHeight) / 2 - font.ascender
        glyph.draw(at: origin, withAttributes: attributes)
    }

    private static func render(_ draw: () -> Void) -> UIImage {
        UIGraphicsImageRenderer(size: size).image { _ in draw() }.withRenderingMode(.alwaysTemplate)
    }

    private static func centeredOrigin(for glyphSize: CGSize) -> CGPoint {
        CGPoint(x: (size.width - glyphSize.width) / 2, y: (size.height - glyphSize.height) / 2)
    }
}

struct SynchronizeView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var link = ""
    @State private var password = ""
    @State private var isConnecting = false
    @State private var failure: String?
    @State private var authorizing = false
    @State private var uploading = false
    @State private var syncMessage: String?
    let store: PortfolioStore

    var body: some View {
        let hasPassword = store.hasSavedPassword(for: link)
        let readStage = store.ledgerReadStage ?? (isConnecting ? .preparing : nil)
        NavigationStack {
            Form {
                Section("GitHub 账号") {
                    if store.isSignedInToGitHub {
                        LabeledContent("已登录", value: store.gitHubLogin.map { "@\($0)" } ?? "GitHub")
                    }
                    Button(store.isSignedInToGitHub ? "重新登录 GitHub" : "登录 GitHub") {
                        failure = nil
                        syncMessage = nil
                        authorizing = true
                    }
                    .disabled(uploading || isConnecting)
                }

                Section("Gist 备份") {
                    TextField("Gist 链接或 ID", text: $link)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                    SecureField(hasPassword ? "同步密码已保存，留空沿用" : "桌面端同步密码", text: $password)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                .disabled(isConnecting || uploading)
                if readStage == nil, let message = failure ?? store.ledgerSyncError {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                HStack {
                    Button("读取账本", action: readLedger)
                        .layoutPriority(1)
                        .disabled(!store.isSignedInToGitHub || readStage != nil || uploading || link.isEmpty ||
                                  (!hasPassword && password.isEmpty))
                    if let readStage {
                        Spacer()
                        Text(readStage.rawValue)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.trailing)
                        ProgressView()
                            .controlSize(.small)
                            .accessibilityHidden(true)
                    }
                }
                if !store.configuredGist.isEmpty {
                    Section("手机账本变更") {
                        if !store.pendingTrades.isEmpty || store.hasPendingWatchlistOrder {
                            let pending = store.pendingTrades.count + (store.hasPendingWatchlistOrder ? 1 : 0)
                            LabeledContent("待同步", value: "\(pending) 项")
                            Button(uploading ? "正在加密上传…" : "上传账本变更") {
                                uploadTrades()
                            }
                            .disabled(!store.isSignedInToGitHub || uploading || isConnecting)
                        }
                        ForEach(store.portfolio?.tradeConflicts ?? []) { conflict in
                            Text("\(conflict.quoteId)  \(conflict.reason)")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        if let syncMessage {
                            Text(syncMessage).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .navigationTitle("同步设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                        .disabled(isConnecting || uploading)
                }
            }
            .interactiveDismissDisabled(isConnecting || uploading)
            .sheet(isPresented: $authorizing) {
                GitHubAuthorizationView(store: store)
            }
            .onChange(of: store.configuredGist, initial: true) { _, gist in
                if link.isEmpty { link = gist }
            }
        }
    }

    private func readLedger() {
        isConnecting = true
        failure = nil
        syncMessage = nil
        Task {
            do {
                try await store.connect(link: link, password: password)
            } catch {
                isConnecting = false
                failure = error.localizedDescription
                return
            }
            isConnecting = false
            password = ""
            dismiss()
            await store.refreshManually(syncLedger: false)
        }
    }

    private func uploadTrades() {
        uploading = true
        syncMessage = nil
        Task {
            defer { uploading = false }
            do {
                try await store.uploadPendingTrades()
                syncMessage = store.pendingTrades.isEmpty
                    ? "已更新 GitHub Gist 备份，桌面端可直接恢复"
                    : "仍有变更待同步，请核对下方的冲突"
            } catch {
                syncMessage = error.localizedDescription
            }
        }
    }
}

private struct ProfitLabel: View {
    let title: String
    let value: Double?
    let percentage: Double?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Text(amount(value, currency: "CNY"))
                .font(.title3.weight(.semibold))
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .foregroundStyle(direction(value))
            Text(percent(percentage))
                .font(.callout)
                .monospacedDigit()
                .foregroundStyle(direction(percentage))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 15))
    }
}

struct RoundedGroupTabs<Option: Hashable>: View {
    let title: String
    let options: [Option]
    @Binding var selection: Option
    var height: CGFloat = 34
    var cornerRadius: CGFloat = headerControlCornerRadius
    let optionTitle: (Option) -> String

    var body: some View {
        let inset: CGFloat = 3
        HStack(spacing: 0) {
            ForEach(options, id: \.self) { option in
                let selected = selection == option
                Button {
                    selection = option
                } label: {
                    Text(optionTitle(option))
                        .font(.subheadline.weight(selected ? .semibold : .regular))
                        .foregroundStyle(selected ? Color.primary : Color.secondary)
                        .frame(maxWidth: .infinity, minHeight: height - 2 * inset)
                        .background {
                            if selected {
                                RoundedRectangle(cornerRadius: cornerRadius - inset)
                                    .fill(Color(uiColor: .secondarySystemGroupedBackground))
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(inset)
        .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: cornerRadius))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
    }
}

private struct ToolbarIconRotation: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let active: Bool

    func body(content: Content) -> some View {
        let spins = active && !reduceMotion
        TimelineView(.animation(paused: !spins)) { timeline in
            let phase = timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1)
            content.rotationEffect(.degrees(spins ? phase * 360 : 0))
        }
    }
}

struct RefreshIconButton: View {
    @ScaledMetric(relativeTo: .body) private var iconSize: CGFloat = 25
    let title: String
    let refreshing: Bool
    var available = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            RefreshArrow()
                .stroke(style: StrokeStyle(lineWidth: iconSize / 12, lineCap: .round, lineJoin: .round))
                .frame(width: iconSize, height: iconSize)
                .modifier(ToolbarIconRotation(active: refreshing))
        }
        .accessibilityLabel(title)
        .accessibilityValue(refreshing ? "正在刷新" : "")
        .disabled(refreshing || !available)
    }
}

private struct RefreshArrow: Shape {
    func path(in rect: CGRect) -> Path {
        let center = CGPoint(x: rect.midX, y: rect.midY)
        let size = min(rect.width, rect.height)
        let radius = size * 0.31
        let arrowSize = size * 0.13
        let tip = CGPoint(x: center.x + size * 0.1, y: center.y - radius)
        var path = Path()
        path.addArc(center: center, radius: radius, startAngle: .zero, endAngle: .degrees(270), clockwise: false)
        path.addLine(to: tip)
        path.move(to: CGPoint(x: tip.x - arrowSize, y: tip.y - arrowSize))
        path.addLine(to: tip)
        path.addLine(to: CGPoint(x: tip.x - arrowSize, y: tip.y + arrowSize))
        return path
    }
}

private struct StockRow: View {
    @ScaledMetric(relativeTo: .body) private var nameSize: CGFloat = 19
    @ScaledMetric(relativeTo: .callout) private var priceSize: CGFloat = 18

    let stock: Portfolio.Stock

    private static let metricColumns = [
        GridItem(.flexible(minimum: 0), spacing: 8, alignment: .leading),
        GridItem(.flexible(minimum: 0), spacing: 8, alignment: .center),
        GridItem(.flexible(minimum: 0), alignment: .trailing)
    ]

    private static let quoteTimeFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .autoupdatingCurrent
        formatter.dateFormat = "MM-dd HH:mm:ss"
        return formatter
    }()

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                stockIdentity
                Spacer(minLength: 0)
                let price = StockNumber.price(stock.quote?.latest, currency: stock.quote?.currency)
                AnimatedStockNumber(number: price, alignment: .trailing)
                    .font(.system(size: priceSize, weight: .semibold))
                    .minimumScaleFactor(0.8)
                    .layoutPriority(1)
                    .accessibilityLabel("现价 " + price.text)
            }

            dailyMetrics

            if let batch = stock.tBatches.first {
                StockTBatchSummary(batch: batch, additionalCount: stock.tBatches.count - 1)
                    .id(batch.id)
            }

            quoteMetadata
        }
        .monospacedDigit()
        .lineLimit(1)
        .allowsTightening(true)
    }

    private var stockIdentity: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(stock.name)
                .font(.system(size: nameSize, weight: .semibold))
                .foregroundStyle(stock.holdingProfit?.tint ?? .primary)
            Text(stock.code + (stock.market.map { " · " + $0 } ?? ""))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .layoutPriority(1)
        }
    }

    private var dailyMetrics: some View {
        let change = stock.quote?.priceChange
        let changePercent = stock.quote?.changePercent
        let profit = stock.metrics?.cnyTodayProfit

        return LazyVGrid(columns: Self.metricColumns) {
            StockRowMetric(label: "涨跌额", number: .price(change, currency: stock.quote?.currency))
            StockRowMetric(label: "涨跌幅", number: .rate(changePercent), alignment: .center)
            StockRowMetric(label: "收益", number: .money(profit, currency: "CNY"), alignment: .trailing)
        }
        .font(.system(size: priceSize))
        .minimumScaleFactor(0.8)
    }

    private var quoteMetadata: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                if let quote = stock.quote {
                    let time = parseQuoteDate(quote.dataAt).map { Self.quoteTimeFormatter.string(from: $0) } ?? "时间未知"
                    Text(time).layoutPriority(1)
                    Text("· " + quote.source.title)
                    if stock.quoteStatus == .stale {
                        Text("· " + stock.quoteStatus.title)
                    }
                } else {
                    Text("暂无行情")
                }
            }
            Spacer(minLength: 0)
            if let profit = stock.holdingProfit {
                rowProfit("持仓收益", number: .money(profit.value, currency: profit.currency))
            } else if let closed = stock.closedProfit {
                rowProfit("已清仓收益", number: .money(closed, currency: "CNY"))
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
    }

    private func rowProfit(_ label: String, number: StockNumber) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(label)
            AnimatedStockNumber(number: number, alignment: .trailing)
                .foregroundStyle(direction(number.value))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.85)
        .layoutPriority(1)
        .accessibilityElement(children: .combine)
    }
}

private struct StockTBatchSummary: View {
    let batch: Portfolio.TBatch
    let additionalCount: Int

    private static let columns = [
        GridItem(.flexible(minimum: 0), spacing: 8, alignment: .leading),
        GridItem(.flexible(minimum: 0), spacing: 8, alignment: .center),
        GridItem(.flexible(minimum: 0), spacing: 8, alignment: .center),
        GridItem(.flexible(minimum: 0), alignment: .trailing)
    ]

    var body: some View {
        LazyVGrid(columns: Self.columns) {
            let title = additionalCount > 0 ? "\(batch.title) · 另\(additionalCount)批" : batch.title
            Text(title)
                .fontWeight(.semibold)
                .accessibilityLabel(additionalCount > 0 ? "\(batch.title)，另有 \(additionalCount) 个批次" : batch.title)
            let quantity = batch.remainingQuantity.formatted()
            Text("\(quantity) 股")
                .accessibilityLabel("剩余股数 \(quantity) 股")
            StockRowMetric(label: "均价", number: .price(batch.averageCost, currency: batch.currency),
                           alignment: .center, tint: .secondary, showsLabel: batch.direction == .reverse)
            StockRowMetric(label: "浮动", number: .money(batch.floatingProfit, currency: batch.currency),
                           alignment: .trailing, showsLabel: true)
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .minimumScaleFactor(0.93)
        .accessibilityElement(children: .combine)
    }
}

private struct StockRowMetric: View {
    let label: String
    let number: StockNumber
    var alignment: HorizontalAlignment = .leading
    var tint: Color?
    var showsLabel = false

    private var valueText: some View {
        AnimatedStockNumber(number: number, alignment: alignment)
            .foregroundStyle(tint ?? direction(number.value))
    }

    var body: some View {
        Group {
            if showsLabel {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 3) {
                        Text(label).foregroundStyle(.secondary)
                        valueText
                    }
                    .fixedSize(horizontal: true, vertical: false)

                    valueText
                }
            } else {
                valueText
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label + " " + number.text)
    }
}

func amount(_ value: Double?, currency: String?) -> String {
    guard let value, let currency else { return "--" }
    return value.formatted(.currency(code: currency).precision(.fractionLength(2)))
}

func percent(_ value: Double?, showsPositiveSign: Bool = true) -> String {
    guard let value else { return "--" }
    return (value / 100).formatted(.percent.precision(.fractionLength(2))
        .sign(strategy: showsPositiveSign ? .always(includingZero: false) : .automatic))
}

func direction(_ value: Double?) -> Color {
    guard let value, value != 0 else { return .primary }
    return value > 0 ? .red : .green
}

func quotePrice(_ value: Double?, currency: String?) -> String {
    guard let value, let currency else { return "--" }
    return value.formatted(.currency(code: currency).precision(.fractionLength(2...4)))
}

func timestamp(_ value: String?) -> String {
    guard let date = parseQuoteDate(value) else { return "时间未知" }
    return date.formatted(date: .abbreviated, time: .shortened)
}
