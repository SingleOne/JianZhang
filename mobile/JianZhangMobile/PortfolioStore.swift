import Foundation
import Observation

@MainActor
@Observable
final class PortfolioStore {
    private let kernel = PortfolioKernel()
    private let quoteClient: QuoteClient
    let eastmoney: EastmoneyVerification
    let liveActivity = MarketLiveActivity()
    private static let quoteSettingsKey = "quoteRefreshSettings"

    private struct QuoteFlight {
        let task: Task<Void, Never>
        let automatic: Bool
    }

    @ObservationIgnored private var quoteFlight: QuoteFlight?
    @ObservationIgnored private var marketFlight: Task<Void, Never>?
    @ObservationIgnored private var requestedMarketIndexIDs: [String] = []
    private(set) var marketIndexCatalog: MarketIndexCatalog?
    private(set) var marketIndexSelectionError: String?

    var selectedMarketIndexIDs: [String] {
        if let selection = snapshot?.marketIndexSelection,
           selection.updatedAt > (portfolio?.marketIndexChangedAt ?? 0) {
            return selection.marketIndexIds
        }
        return portfolio?.marketIndexIds ?? marketIndexCatalog?.defaults ?? []
    }

    var marketIndices: [MarketQuoteTarget] {
        let selected = Set(selectedMarketIndexIDs)
        return marketIndexCatalog?.options.filter { selected.contains($0.id) }.map(\.quoteTarget) ?? []
    }
    private(set) var marketQuotes: [String: MarketQuote] = [:]
    private(set) var marketQuoteError: String?
    private(set) var refreshingMarketQuotes = false
    private var localQuoteSettings = UserDefaults.standard.data(forKey: quoteSettingsKey).flatMap {
        try? JSONDecoder().decode(QuoteRefreshSettings.self, from: $0).normalized
    }

    private struct Snapshot: Codable {
        let gistID: String
        var ledger: String
        var research: String?
        var marketIndexSelection: MarketIndexSelection?
        var tag: String?
        var quotes: [MarketQuote]
        var pendingTrades: [MobileLedgerChange]?
        var publishedTradeIDs: [String]?
        var deviceID: String?
        var alertState: String?
        var alertHistory: [MarketAlertEvent]?
    }

    private var snapshot: Snapshot?
    private var connection = GistConnection()
    private var needsConnectionRestore = false
    private var credentials: GistCredentials? { connection.credentials }
    private(set) var portfolio: Portfolio?
    private(set) var research: MobileResearch?
    private(set) var ledgerRevision = UUID()
    private var isRefreshing = false
    private var ledgerError: String?
    private var quoteErrors: [QuoteRefreshGroup: String] = [:]

    init() {
        let eastmoney = EastmoneyVerification()
        self.eastmoney = eastmoney
        quoteClient = QuoteClient(eastmoney: eastmoney)
    }

    var quoteRefreshSettings: QuoteRefreshSettings {
        get { localQuoteSettings ?? portfolio?.quoteRefreshSettings?.normalized ?? .defaults }
        set {
            let settings = newValue.normalized
            localQuoteSettings = settings
            UserDefaults.standard.set(try? JSONEncoder().encode(settings), forKey: Self.quoteSettingsKey)
        }
    }
    var usesLocalQuoteSettings: Bool { localQuoteSettings != nil }

    func useDesktopQuoteSettings() {
        localQuoteSettings = nil
        UserDefaults.standard.removeObject(forKey: Self.quoteSettingsKey)
    }

    var quoteError: String? {
        var messages: [String] = []
        for group in QuoteRefreshGroup.allCases {
            if let issue = quoteErrors[group], !messages.contains(issue) {
                messages.append(issue)
            }
        }
        return messages.isEmpty ? nil : messages.joined(separator: " ")
    }

    var error: String? {
        let messages = [ledgerError, quoteError].compactMap { $0 }
        return messages.isEmpty ? nil : messages.joined(separator: " ")
    }

    var alertHistory: [MarketAlertEvent] { snapshot?.alertHistory ?? [] }
    var configuredGist: String { credentials?.gistID ?? "" }
    var isSignedInToGitHub: Bool { connection.account != nil }
    var gitHubLogin: String? { connection.account?.login }
    var ledgerSyncError: String? { ledgerError }
    var pendingTrades: [MobileLedgerChange] { snapshot?.pendingTrades ?? [] }
    var publishedTradeCount: Int {
        let published = Set(snapshot?.publishedTradeIDs ?? [])
        return pendingTrades.filter { published.contains($0.id) }.count
    }

    func restore() async {
        guard snapshot == nil || needsConnectionRestore else { return }
        do {
            try await lockLedger()
            defer { isRefreshing = false }
            connection = try GistConnection.load()
            needsConnectionRestore = false
            guard let credentials, snapshot?.gistID != credentials.gistID,
                  let cached = try readSnapshot(), cached.gistID == credentials.gistID else { return }
            try await apply(cached)
        } catch {
            if !Task.isCancelled { ledgerError = error.localizedDescription }
        }
    }

    private func restoreForLiveActivity() async throws {
        guard snapshot == nil else { return }
        try await lockLedger()
        defer { isRefreshing = false }
        guard snapshot == nil, let cached = try readSnapshot() else { return }
        needsConnectionRestore = true
        try await apply(cached)
    }

    func connect(link: String, password: String) async throws {
        let configuration = try GistCredentials(link: link, password: password)
        try await lockLedger()
        defer { isRefreshing = false }
        guard let account = connection.account else {
            throw MobileError.message("请先登录 GitHub，再读取账本")
        }
        let existing = snapshot?.gistID == configuration.gistID ? snapshot : nil
        if existing == nil && !pendingTrades.isEmpty {
            throw MobileError.message("当前 Gist 仍有待同步变更")
        }
        guard let result = try await GistBackup(kernel: kernel).download(
            configuration, account: account, previousTag: nil
        ) else {
            throw MobileError.message("Gist 没有返回备份内容")
        }
        var updated = existing ?? Snapshot(gistID: configuration.gistID, ledger: result.ledger, tag: nil, quotes: [])
        if credentials?.password != configuration.password { updated.publishedTradeIDs = [] }
        updated.ledger = result.ledger
        updated.research = result.research
        updated.marketIndexSelection = result.marketIndexSelection
        updated.tag = result.tag
        var connected = connection
        connected.credentials = configuration
        try connected.save()
        try await apply(updated)
        if credentials?.gistID != configuration.gistID { quoteErrors = [:] }
        connection = connected
        ledgerError = nil
    }

    func setGitHubAccount(_ account: GitHubAccount) async throws {
        try await lockLedger()
        defer { isRefreshing = false }
        var connected = connection
        connected.account = account
        try connected.save()
        connection = connected
        ledgerError = nil
    }

    func stockFundsFlow(_ quoteId: String) async throws -> StockFundsFlow {
        try await quoteClient.stockFundsFlow(quoteId, kernel: kernel)
    }

    func marketDistribution() async throws -> MarketDistributionSummary {
        try await quoteClient.marketDistribution(kernel: kernel)
    }

    func marketTurnoverHistory() async throws -> MarketTurnoverHistory {
        try await quoteClient.marketTurnoverHistory(kernel: kernel)
    }

    func marketFunds() async throws -> MarketFundsSummary {
        try await quoteClient.marketFunds(kernel: kernel)
    }

    func portfolioLedgerEntries() async throws -> [PortfolioLedgerRow] {
        guard let snapshot else { throw MobileError.message("请先同步账本") }
        return try await kernel.portfolioLedger(snapshot.ledger, pending: snapshot.pendingTrades ?? [])
    }

    func profitCalendar(_ period: ProfitCalendarPeriod) async throws -> ProfitCalendarResult {
        guard let snapshot else { throw MobileError.message("请先同步账本") }
        let pending = snapshot.pendingTrades ?? []
        let calendar = portfolio?.quoteMarketCalendar ?? "{}"
        let plan = try await kernel.profitCalendarPlan(snapshot.ledger, pending: pending, period: period)
        let history = try await calendarHistory(plan, calendar: calendar)
        return try await kernel.profitCalendar(snapshot.ledger, pending: pending, period: period,
                                               quotes: snapshot.quotes, history: history)
    }

    private func calendarHistory(_ plan: ProfitCalendarPlan, calendar: String) async throws -> [String: [StockChartData.Bar]] {
        var history: [String: [StockChartData.Bar]] = [:]
        for start in stride(from: 0, to: plan.quoteIds.count, by: 4) {
            try Task.checkCancellation()
            await withTaskGroup(of: StockChartData?.self) { group in
                for quoteId in plan.quoteIds[start..<min(start + 4, plan.quoteIds.count)] {
                    group.addTask { [quoteClient, kernel] in
                        let request = StockChartRequest(quoteId: quoteId, period: .daily,
                                                        adjustment: .none, historyLimit: plan.limit)
                        return try? await quoteClient.fetchChart(request, calendar: calendar, kernel: kernel)
                    }
                }
                for await result in group {
                    if let result { history[result.quoteId] = result.bars }
                }
            }
        }
        try Task.checkCancellation()
        return history
    }

    func searchStocks(_ query: String) async throws -> [StockSearchResult] {
        try await quoteClient.searchStocks(query, kernel: kernel)
    }

    func addWatchlistStock(_ stock: StockSearchResult) async throws {
        guard snapshot != nil else { throw MobileError.message("请先连接 Gist 同步账本") }
        guard portfolio?.stocks.contains(where: { $0.id == stock.id }) != true else { return }
        try await record(MobileWatchlistAdd(stock))
    }

    func searchPreviewQuote(_ stock: StockSearchResult) async throws -> MarketQuote? {
        let target = MarketQuoteTarget(quoteId: stock.id, code: stock.code, name: stock.name, market: stock.market)
        return try await quoteClient.fetch([target], kernel: kernel).first
    }

    func loadMarketIndexCatalog() async {
        guard marketIndexCatalog == nil else { return }
        do {
            marketIndexCatalog = try await kernel.marketIndexCatalog()
            marketIndexSelectionError = nil
        } catch {
            if !Task.isCancelled { marketIndexSelectionError = error.localizedDescription }
        }
    }

    func saveMarketIndexSelection(_ ids: Set<String>) async throws {
        try await lockLedger()
        defer { isRefreshing = false }
        guard let credentials, let account = connection.account else {
            throw MobileError.message("请先登录 GitHub 并连接 Gist")
        }
        // A new backup can invalidate the phone's saved password or carry a newer selection.
        try await refreshLedger(credentials, account: account)
        guard var snapshot, let marketIndexCatalog else {
            throw MobileError.message("尚未读取指数选项")
        }
        let selection = MarketIndexSelection(
            gistId: credentials.gistID,
            marketIndexIds: marketIndexCatalog.options.map(\.id).filter { ids.contains($0) },
            updatedAt: max(Int64(Date().timeIntervalSince1970 * 1000),
                           max(portfolio?.marketIndexChangedAt ?? 0, snapshot.marketIndexSelection?.updatedAt ?? 0) + 1)
        )
        try await GistBackup(kernel: kernel).uploadMarketIndexSelection(
            selection, credentials: credentials, account: account
        )
        snapshot.marketIndexSelection = selection
        snapshot.tag = nil
        try save(snapshot)
        self.snapshot = snapshot
    }

    func refreshMarketIndices() async {
        await loadMarketIndexCatalog()
        while let marketFlight {
            await marketFlight.value
            if !Task.isCancelled, marketIndices.map(\.id) != requestedMarketIndexIDs { continue }
            return
        }
        guard !Task.isCancelled, marketIndexCatalog != nil else { return }
        let indices = marketIndices
        requestedMarketIndexIDs = indices.map(\.id)
        marketQuoteError = nil
        guard !indices.isEmpty else { return }
        let task = Task {
            defer {
                refreshingMarketQuotes = false
                marketFlight = nil
            }
            refreshingMarketQuotes = true
            do {
                let quotes = try await quoteClient.fetch(indices, kernel: kernel)
                for quote in quotes {
                    if let previous = parseQuoteDate(marketQuotes[quote.quoteId]?.dataAt),
                       !(parseQuoteDate(quote.dataAt).map { $0 >= previous } ?? false) {
                        continue
                    }
                    marketQuotes[quote.quoteId] = quote
                }
                marketQuoteError = nil
            } catch {
                marketQuoteError = error.localizedDescription
            }
        }
        marketFlight = task
        await task.value
    }

    func stockChart(_ request: StockChartRequest) async throws -> StockChartData {
        try await quoteClient.fetchChart(request, calendar: portfolio?.quoteMarketCalendar ?? "{}", kernel: kernel)
    }

    func chartRefreshInterval(_ period: StockChartPeriod) async throws -> Duration {
        try await kernel.chartRefreshInterval(period)
    }

    func isChartMarketOpen(_ quoteId: String) async throws -> Bool {
        try await kernel.marketOpenQuoteIds([quoteId], calendar: portfolio?.quoteMarketCalendar ?? "{}").contains(quoteId)
    }

    func stockLedger(_ quoteId: String) async throws -> Portfolio.StockLedger {
        guard let snapshot else { throw MobileError.message("请先同步账本") }
        return try await kernel.stockLedger(snapshot.ledger, pending: pendingTrades, quoteId: quoteId)
    }

    func record<Draft: Encodable>(_ draft: Draft) async throws {
        guard var snapshot, !isRefreshing else { throw MobileError.message("账本正在更新，请重试") }
        isRefreshing = true
        defer { isRefreshing = false }
        let previous = snapshot.pendingTrades ?? []
        let json = String(decoding: try JSONEncoder().encode(draft), as: UTF8.self)
        let entry = try await kernel.prepareTrade(json, ledger: snapshot.ledger, pending: previous)
        snapshot.pendingTrades = previous + [entry]
        if snapshot.deviceID == nil { snapshot.deviceID = UUID().uuidString.lowercased() }
        try await apply(snapshot)
    }

    func uploadPendingTrades() async throws {
        guard let credentials, !isRefreshing else { throw MobileError.message("账本正在更新，请重试") }
        guard let account = connection.account else { throw MobileError.message("请先登录 GitHub") }
        isRefreshing = true
        defer { isRefreshing = false }
        try await refreshLedger(credentials, account: account)
        ledgerError = nil
        guard var snapshot, let deviceID = snapshot.deviceID, !pendingTrades.isEmpty else { return }
        let trades = pendingTrades
        try await GistBackup(kernel: kernel).uploadTrades(
            trades, deviceID: deviceID, credentials: credentials, account: account
        )
        snapshot.publishedTradeIDs = trades.map(\.id)
        try save(snapshot)
        self.snapshot = snapshot
    }

    private func refreshLedger(_ credentials: GistCredentials, account: GitHubAccount,
                               ignoreTag: Bool = false) async throws {
        // Reload unchanged Gists once when the local cache predates the current ledger settings.
        let canUseTag = portfolio?.supportsTrading == true && portfolio?.quoteRefreshSettings != nil &&
            portfolio?.hasTradingFeeSettings == true && portfolio?.marketIndexIds != nil &&
            snapshot?.research != nil
        let previousTag = canUseTag && !ignoreTag ? snapshot?.tag : nil
        guard let result = try await GistBackup(kernel: kernel).download(
            credentials, account: account, previousTag: previousTag
        ) else { return }
        var updated = snapshot ?? Snapshot(gistID: credentials.gistID, ledger: result.ledger, tag: nil, quotes: [])
        updated.ledger = result.ledger
        updated.research = result.research
        updated.marketIndexSelection = result.marketIndexSelection
        updated.tag = result.tag
        try await apply(updated)
    }

    func synchronizeLedger(ignoreTag: Bool = false) async {
        do {
            try await lockLedger()
        } catch {
            return
        }
        defer { isRefreshing = false }
        guard let credentials else { return }
        guard let account = connection.account else {
            ledgerError = "请登录 GitHub 后同步账本"
            return
        }
        do {
            try await refreshLedger(credentials, account: account, ignoreTag: ignoreTag)
            try Task.checkCancellation()
            ledgerError = nil
        } catch {
            if !Task.isCancelled { ledgerError = "账本同步失败。\(error.localizedDescription)" }
        }
    }

    func refreshManually(syncLedger: Bool) async {
        if syncLedger { await synchronizeLedger() }
        await refreshQuotes(Set(QuoteRefreshGroup.allCases), automatic: false)
    }

    func refreshLiveActivityInBackground() async throws {
        guard liveActivity.isRunning else { return }
        let preferences = liveActivity.preferences
        try await restoreForLiveActivity()
        guard let portfolio, let gistID = snapshot?.gistID else { return }
        let stocks = preferences.display == .stock
            ? portfolio.stocks.filter { $0.id == preferences.quoteId }
            : portfolio.stocks
        guard !stocks.isEmpty else { return }
        let open = try await kernel.marketOpenQuoteIds(stocks.map(\.id), calendar: portfolio.quoteMarketCalendar)
        guard !open.isEmpty else { return }
        try Task.checkCancellation()
        let fresh = try await quoteClient.fetch(stocks.filter { open.contains($0.id) }, kernel: kernel)
        guard liveActivity.isRunning, liveActivity.preferences == preferences else { return }
        try await mergeQuotes(fresh, gistID: gistID, evaluateAlerts: false)
        await liveActivity.waitForPublication()
    }

    func runAutomaticQuotes(_ settings: QuoteRefreshSettings) async {
        let clock = ContinuousClock()
        var schedule = QuoteRefreshSchedule(settings: settings, now: clock.now)
        while !Task.isCancelled, let deadline = schedule.nextDeadline {
            do {
                try await clock.sleep(until: deadline, tolerance: .milliseconds(50))
            } catch {
                return
            }
            let groups = schedule.groupsDue(at: clock.now)
            if !groups.isEmpty { await refreshQuotes(groups, automatic: true) }
        }
    }

    private func refreshQuotes(_ groups: Set<QuoteRefreshGroup>, automatic: Bool) async {
        while let flight = quoteFlight {
            await flight.task.value
            // The manual request covers both groups. When it follows an automatic batch,
            // still run it, since it can refresh additional or closed markets.
            guard !automatic, flight.automatic, !Task.isCancelled else { return }
        }
        guard !Task.isCancelled else { return }
        let task = Task {
            defer { quoteFlight = nil }
            await fetchQuotes(groups, automatic: automatic)
        }
        quoteFlight = QuoteFlight(task: task, automatic: automatic)
        await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
    }

    private func fetchQuotes(_ groups: Set<QuoteRefreshGroup>, automatic: Bool) async {
        guard let portfolio, let gistID = snapshot?.gistID else { return }
        let scope = automatic ? groups.intersection(quoteRefreshSettings.automaticGroups) : groups
        var stocks = portfolio.stocks.filter { scope.contains($0.refreshGroup) }
        guard !stocks.isEmpty else { return }

        do {
            if automatic {
                let open = try await kernel.marketOpenQuoteIds(
                    stocks.map(\.id), calendar: portfolio.quoteMarketCalendar
                )
                stocks.removeAll { !open.contains($0.id) }
                guard !stocks.isEmpty else { return }
            }
            try Task.checkCancellation()
            let fresh = try await quoteClient.fetch(stocks, kernel: kernel)
            try await mergeQuotes(fresh, gistID: gistID)
            guard snapshot?.gistID == gistID else { return }

            let received = Set(fresh.map(\.quoteId))
            for group in Set(stocks.map(\.refreshGroup)) {
                let missing = stocks.filter { $0.refreshGroup == group && !received.contains($0.id) }
                if missing.isEmpty {
                    quoteErrors[group] = nil
                } else {
                    let codes = missing.prefix(3).map(\.code).joined(separator: "、")
                    let extra = missing.count > 3 ? "等 \(missing.count) 只" : ""
                    quoteErrors[group] = "行情源未返回 \(codes)\(extra) 的新报价。"
                }
            }
        } catch {
            guard !Task.isCancelled, snapshot?.gistID == gistID else { return }
            let issue = "行情更新失败，已保留最近报价。\(error.localizedDescription)"
            for group in Set(stocks.map(\.refreshGroup)) { quoteErrors[group] = issue }
        }
    }

    private func mergeQuotes(_ fresh: [MarketQuote], gistID: String, evaluateAlerts: Bool = true) async throws {
        // Quote requests may run while a trade or Gist operation is in flight. Commit
        // against the latest snapshot once that operation has published its result.
        try await lockLedger()
        defer { isRefreshing = false }
        guard var snapshot, snapshot.gistID == gistID, let portfolio else { return }

        let ids = Set(portfolio.stocks.map(\.id))
        var quotesByID = Dictionary(
            snapshot.quotes.filter { ids.contains($0.quoteId) }.map { ($0.quoteId, $0) },
            uniquingKeysWith: { _, newer in newer }
        )
        var freshQuoteIds: Set<String> = []
        for quote in fresh where ids.contains(quote.quoteId) {
            if let oldDate = parseQuoteDate(quotesByID[quote.quoteId]?.dataAt) {
                guard let newDate = parseQuoteDate(quote.dataAt), newDate >= oldDate else { continue }
            }
            quotesByID[quote.quoteId] = quote
            freshQuoteIds.insert(quote.quoteId)
        }
        snapshot.quotes = Array(quotesByID.values)
        try await apply(snapshot, freshQuoteIds: evaluateAlerts ? freshQuoteIds : [])
    }

    private func lockLedger() async throws {
        while isRefreshing {
            try await Task.sleep(for: .milliseconds(100))
        }
        try Task.checkCancellation()
        isRefreshing = true
    }

    private func apply(_ next: Snapshot, freshQuoteIds: Set<String> = []) async throws {
        var updated = next
        let display = try await kernel.evaluate(
            next.ledger, quotes: next.quotes, pending: next.pendingTrades ?? [],
            alertState: next.alertState ?? "{}", freshQuoteIds: freshQuoteIds
        )
        updated.alertState = display.alertState
        let priorEvents = next.alertHistory ?? []
        let priorIDs = Set(priorEvents.map(\.id))
        let newEvents = display.alertEvents.filter { !priorIDs.contains($0.id) }
        if !newEvents.isEmpty {
            updated.alertHistory = Array((newEvents + priorEvents).prefix(100))
        }
        let confirmed = Set(display.acknowledgedTradeIDs)
        updated.pendingTrades?.removeAll { confirmed.contains($0.id) }
        updated.publishedTradeIDs?.removeAll { confirmed.contains($0) }
        try Task.checkCancellation()
        try save(updated)
        if snapshot?.ledger != updated.ledger || pendingTrades.map(\.id) != (updated.pendingTrades ?? []).map(\.id) {
            ledgerRevision = UUID()
        }
        if snapshot?.research != updated.research {
            research = updated.research.flatMap {
                try? JSONDecoder().decode(MobileResearch.self, from: Data($0.utf8))
            }
        }
        snapshot = updated
        portfolio = display
        liveActivity.publish(from: display)
        if !newEvents.isEmpty {
            Task { await MarketNotifications.shared.post(newEvents) }
        }
    }

    private func snapshotURL() throws -> URL {
        var directory = try FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ).appending(path: "见涨")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        return directory.appending(path: "ledger.json")
    }

    private func readSnapshot() throws -> Snapshot? {
        let url = try snapshotURL()
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        return try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: url))
    }

    private func save(_ snapshot: Snapshot) throws {
        // A system refresh can cold-launch the app while the phone is locked.
        try JSONEncoder().encode(snapshot).write(
            to: snapshotURL(), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        )
    }
}
