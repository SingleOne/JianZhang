import SwiftUI
import UIKit

struct PortfolioView: View {
    @Environment(\.scenePhase) private var scenePhase
    @ScaledMetric(relativeTo: .footnote) private var ledgerIconSpacing: CGFloat = 6.5
    @State private var selectedTab = Tab.holdings
    @State private var paths: [Tab: [Route]] = [:]
    @State private var priorityOnly = false
    @State private var refreshingQuotes = false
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
        case watchlist, market, holdings, trading, search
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

    private var scheduleID: ScheduleID {
        let showsPortfolio = paths[selectedTab]?.isEmpty ?? true
        return ScheduleID(
            phase: scenePhase,
            settings: showsPortfolio && store.portfolio?.stocks.isEmpty == false
                ? store.quoteRefreshSettings : nil
        )
    }

    var body: some View {
        let schedule = scheduleID
        TabView(selection: $selectedTab) {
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

            tab(.market, title: "市场", icon: "chart.line.uptrend.xyaxis") {
                MarketOverviewView(store: store, active: selectedTab == .market && scenePhase == .active)
                    .toolbar {
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            Button("刷新指数", systemImage: "arrow.clockwise") {
                                Task { await store.refreshMarketIndices() }
                            }
                            .disabled(store.refreshingMarketQuotes)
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
        .onChange(of: MarketNotifications.shared.pendingQuoteId, initial: true) { _, _ in
            openPendingStock()
        }
        .onChange(of: store.portfolio != nil) { _, _ in
            openPendingStock()
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            store.liveActivity.restore()
            await store.restore()
            store.liveActivity.publish(from: store.portfolio)
            await store.synchronizeLedger()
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
                if selectedTab == .market { await store.refreshMarketIndices() }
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
        Button("设置", systemImage: "gearshape") { presentedSheet = .settings }
    }

    private var alertsButton: some View {
        Button("提醒与通知", systemImage: "bell") { presentedSheet = .alerts }
    }

    private var refreshButton: some View {
        Button {
            refreshingQuotes = true
            Task {
                defer { refreshingQuotes = false }
                await store.refreshManually(syncLedger: false)
            }
        } label: {
            if refreshingQuotes {
                ProgressView().controlSize(.small)
            } else {
                Image(systemName: "arrow.clockwise")
            }
        }
        .accessibilityLabel(refreshingQuotes ? "正在刷新行情" : "刷新行情")
        .disabled(refreshingQuotes || store.portfolio?.stocks.isEmpty != false)
    }

    private var watchlist: some View {
        List {
            if let portfolio = store.portfolio {
                Section {
                    Picker("自选范围", selection: $priorityOnly) {
                        Text("全部自选").tag(false)
                        Text("重点关注").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .padding(.vertical, 8)
                    .listRowInsets(EdgeInsets(top: 0, leading: 14, bottom: 0, trailing: 14))
                    .listRowSeparator(.hidden, edges: .top)
                    .listRowBackground(
                        UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16)
                            .fill(Self.stockListBackground)
                    )

                    let stocks = priorityOnly ? portfolio.stocks.filter(\.isPriority) : portfolio.stocks
                    if stocks.isEmpty {
                        if priorityOnly {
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
                        stockLink(stock)
                    }
                }
                .listSectionSeparator(.hidden, edges: .top)
            } else {
                PortfolioLedgerPrompt(connect: connectLedger)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color(uiColor: .systemGroupedBackground))
        .contentMargins(.horizontal, 0, for: .scrollContent)
        .contentMargins(.top, 4, for: .scrollContent)
        .environment(\.defaultMinListRowHeight, 44)
        .refreshable { await store.refreshManually(syncLedger: true) }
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

    private func stockLink(_ stock: Portfolio.Stock) -> some View {
        NavigationLink(value: Route.detail(stock.id)) {
            StockRow(stock: stock)
        }
        .listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
        .listRowBackground(Self.stockListBackground)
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
        guard store.portfolio != nil,
              let quoteId = pendingActivityQuoteId ?? MarketNotifications.shared.pendingQuoteId else { return }
        pendingActivityQuoteId = nil
        MarketNotifications.shared.pendingQuoteId = nil
        showStock(quoteId)
    }

    private func showStock(_ quoteId: String) {
        presentedSheet = nil
        selectedTab = .watchlist
        paths[.watchlist] = [.detail(quoteId)]
    }

    private var overview: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let summary = store.portfolio?.summary {
                HStack(spacing: 8) {
                    ProfitLabel(title: "今日总收益", value: summary.todayProfit,
                                percentage: summary.todayProfitPercent)
                    ProfitLabel(title: "持仓收益", value: summary.totalProfit,
                                percentage: summary.profitPercent)
                }
            }
            syncStatus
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
    let connect: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("同步见涨账本", systemImage: "chart.line.uptrend.xyaxis")
        } description: {
            Text("使用桌面端的 Gist 地址和同步密码，导入持仓和自选。")
        } actions: {
            Button("连接 Gist", action: connect).buttonStyle(.borderedProminent)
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
                Image(uiImage: StockSwipeIcons.reminder)
            }
            .accessibilityLabel("提醒")
            .tint(.orange)

            Button {
                open(.tPosition(stockID))
            } label: {
                Image(uiImage: StockSwipeIcons.tPosition)
            }
            .accessibilityLabel("T 仓管理")
            .tint(.blue)
        }
    }
}

@MainActor
private enum StockSwipeIcons {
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
                    SecureField("桌面端同步密码", text: $password)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                if let message = failure ?? store.ledgerSyncError {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Button {
                    isConnecting = true
                    failure = nil
                    Task {
                        defer { isConnecting = false }
                        do {
                            try await store.connect(link: link, password: password)
                            password = ""
                            dismiss()
                            await store.refreshManually(syncLedger: false)
                        } catch {
                            failure = error.localizedDescription
                        }
                    }
                } label: {
                    HStack {
                        Text("读取账本")
                        if isConnecting {
                            Spacer()
                            ProgressView()
                        }
                    }
                }
                .disabled(!store.isSignedInToGitHub || isConnecting || uploading || link.isEmpty || password.isEmpty)
                if !store.configuredGist.isEmpty {
                    Section("手机账本变更") {
                        if !store.pendingTrades.isEmpty {
                            let uploaded = store.publishedTradeCount
                            LabeledContent("待上传", value: "\(store.pendingTrades.count - uploaded) 项")
                            LabeledContent("已上传，待桌面导入", value: "\(uploaded) 项")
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
            .onAppear { link = store.configuredGist }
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
                    ? "桌面已确认同步"
                    : "已加密上传，请在桌面导入手机变更"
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
                let price = quotePrice(stock.quote?.latest, currency: stock.quote?.currency)
                Text(price)
                    .font(.system(size: priceSize, weight: .semibold))
                    .minimumScaleFactor(0.8)
                    .layoutPriority(1)
                    .accessibilityLabel("现价 " + price)
            }

            dailyMetrics

            if let batch = stock.tBatches.first {
                StockTBatchSummary(batch: batch, additionalCount: stock.tBatches.count - 1)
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
            Text(stock.code + (stock.market.map { " · " + $0 } ?? ""))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .layoutPriority(1)
        }
    }

    private var dailyMetrics: some View {
        let change = stock.quote?.priceChange
        let changeValue = quotePrice(change, currency: stock.quote?.currency)
        let difference = (change ?? 0) > 0 ? "+" + changeValue : changeValue
        let changePercent = stock.quote?.changePercent
        let profit = stock.metrics?.cnyTodayProfit

        return LazyVGrid(columns: Self.metricColumns) {
            StockRowMetric(label: "涨跌额", value: difference, tint: direction(change))
            StockRowMetric(label: "涨跌幅", value: percent(changePercent), tint: direction(changePercent))
            StockRowMetric(label: "收益", value: amount(profit, currency: "CNY"), tint: direction(profit))
        }
        .font(.footnote)
    }

    private var quoteMetadata: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            if let quote = stock.quote {
                let time = parseQuoteDate(quote.dataAt).map { Self.quoteTimeFormatter.string(from: $0) } ?? "时间未知"
                Text(time)
                    .layoutPriority(1)
                Text("· " + quote.source.title)
                if stock.quoteStatus == .stale {
                    Text("· " + stock.quoteStatus.title)
                }
            } else {
                Text("暂无行情")
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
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
            let title = additionalCount > 0 ? "\(batch.title) +\(additionalCount)" : batch.title
            Text(title)
                .fontWeight(.semibold)
                .accessibilityLabel(additionalCount > 0 ? "\(batch.title)，另有 \(additionalCount) 个批次" : batch.title)
            let quantity = batch.remainingQuantity.formatted()
            Text("\(quantity) 股")
                .accessibilityLabel("剩余股数 \(quantity) 股")
            StockRowMetric(label: "均价", value: quotePrice(batch.averageCost, currency: batch.currency),
                           tint: .secondary, showsLabel: batch.direction == .reverse)
            StockRowMetric(label: "浮动", value: amount(batch.floatingProfit, currency: batch.currency),
                           tint: direction(batch.floatingProfit), showsLabel: true)
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .minimumScaleFactor(0.93)
        .accessibilityElement(children: .combine)
    }
}

private struct StockRowMetric: View {
    let label: String
    let value: String
    let tint: Color
    var showsLabel = false

    private var valueText: some View {
        Text(value).foregroundStyle(tint)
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
        .minimumScaleFactor(0.93)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label + " " + value)
    }
}

func amount(_ value: Double?, currency: String?) -> String {
    guard let value, let currency else { return "--" }
    return value.formatted(.currency(code: currency).precision(.fractionLength(2)))
}

func percent(_ value: Double?) -> String {
    guard let value else { return "--" }
    return (value / 100).formatted(.percent.precision(.fractionLength(2)).sign(strategy: .always(includingZero: false)))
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
