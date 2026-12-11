import CoreFoundation
import Foundation

enum QuoteSource: String, Codable, CaseIterable, Sendable {
    case eastmoney = "eastmoney-primary"
    case eastmoneyMirror = "eastmoney-mirror"
    case tencent

    var title: String {
        switch self {
        case .eastmoney: "东方财富"
        case .eastmoneyMirror: "东方财富镜像"
        case .tencent: "腾讯行情"
        }
    }
}

struct MarketQuote: Codable, Sendable {
    let quoteId: String
    let code: String
    let name: String
    let market: String
    let currency: String
    let latest: Double?
    let previousClose: Double?
    let changePercent: Double?
    let change: Double?
    let open: Double?
    let high: Double?
    let low: Double?
    let averagePrice: Double?
    let volume: Double?
    let amount: Double?
    let turnoverRate: Double?
    let volumeUnit: String?
    let updatedAt: String
    let dataAt: String?
    let source: QuoteSource

    var priceChange: Double? {
        if let change { return change }
        guard let latest, let previousClose else { return nil }
        return latest - previousClose
    }
}

func parseQuoteDate(_ value: String?) -> Date? {
    guard let value else { return nil }
    return (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value)) ??
        (try? Date.ISO8601FormatStyle().parse(value))
}

struct MarketQuoteTarget: Decodable, Identifiable, Sendable {
    let quoteId: String
    let code: String
    let name: String
    let market: String?

    var id: String { quoteId }
}

struct QuoteClient {
    struct TencentQuote: Encodable, Sendable {
        let quoteId: String
        let code: String
        let name: String
        let fields: [String]
        let dataAt: String?
    }

    private static let tencentIndices = [
        "100.HSI": "hkHSI",
        "124.HSTECH": "hkHSTECH",
        "100.HSCEI": "hkHSCEI",
        "100.DJIA": "usDJI",
        "100.NDX": "usIXIC",
        "100.SPX": "usINX"
    ]

    let session: URLSession
    let eastmoney: EastmoneyVerification

    init(eastmoney: EastmoneyVerification, session: URLSession = .shared) {
        self.eastmoney = eastmoney
        self.session = session
    }

    func stockFundsFlow(_ quoteId: String, kernel: PortfolioKernel) async throws -> StockFundsFlow {
        do {
            return try await stockFundsFlow(quoteId, kernel: kernel, mirror: false)
        } catch {
            try Task.checkCancellation()
            return try await stockFundsFlow(quoteId, kernel: kernel, mirror: true)
        }
    }

    private func stockFundsFlow(_ quoteId: String, kernel: PortfolioKernel, mirror: Bool) async throws -> StockFundsFlow {
        let url = try await kernel.stockFundsFlowURL(quoteId, mirror: mirror)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue("https://quote.eastmoney.com/", forHTTPHeaderField: "Referer")
        return try await eastmoney.fetch(request) { data in
            try await kernel.readStockFundsFlow(data, quoteId: quoteId)
        }
    }

    func marketDistribution(kernel: PortfolioKernel) async throws -> MarketDistributionSummary {
        return try await eastmoney.fetch(marketRequest(
            host: "push2ex.eastmoney.com", path: "/getTopicZDFenBu",
            parameters: ["ut": "7eea3edcaed734bea9cbfc24409ed989", "dpt": "wz.ztzt"]
        )) { data in
            try await kernel.readMarketDistribution(data)
        }
    }

    func marketFunds(kernel: PortfolioKernel) async throws -> MarketFundsSummary {
        let ids = try await kernel.marketFundsQuoteIDs()
        let parameters = ["fltt": "2", "secids": ids, "fields": "f5,f6,f12,f13,f62,f64,f65,f70,f71,f124"]
        do {
            return try await eastmoney.fetch(marketRequest(
                host: "push2.eastmoney.com", path: "/api/qt/ulist.np/get", parameters: parameters
            )) { data in
                try await kernel.readMarketFunds(data)
            }
        } catch {
            try Task.checkCancellation()
            return try await eastmoney.fetch(marketRequest(
                host: "push2delay.eastmoney.com", path: "/api/qt/ulist.np/get", parameters: parameters
            )) { data in
                try await kernel.readMarketFunds(data)
            }
        }
    }

    func marketTurnoverHistory(kernel: PortfolioKernel) async throws -> MarketTurnoverHistory {
        let asOf = Date()
        let query = try await kernel.marketTurnoverQuery()
        do {
            async let shanghai = eastmoneyDailyTurnover(query.shanghai, limit: query.limit, kernel: kernel)
            async let shenzhen = eastmoneyDailyTurnover(query.shenzhen, limit: query.limit, kernel: kernel)
            let (left, right) = try await (shanghai, shenzhen)
            let source: QuoteSource = left.source == .eastmoneyMirror || right.source == .eastmoneyMirror
                ? .eastmoneyMirror : .eastmoney
            return try await kernel.marketTurnoverHistory(left.points, right.points, source: source, asOf: asOf)
        } catch {
            try Task.checkCancellation()
            async let shanghai = tencentDailyTurnover(query.shanghai, kernel: kernel)
            async let shenzhen = tencentDailyTurnover(query.shenzhen, kernel: kernel)
            return try await kernel.marketTurnoverHistory(shanghai, shenzhen, source: .tencent, asOf: asOf)
        }
    }

    private func eastmoneyDailyTurnover(_ quoteId: String, limit: Int, kernel: PortfolioKernel) async throws
        -> (points: [MarketTurnoverHistory.Point], source: QuoteSource) {
        let parameters = [
            "secid": quoteId, "klt": "101", "fqt": "0", "lmt": String(limit), "end": "20500101",
            "fields1": "f1,f2,f3,f4,f5,f6", "fields2": "f51,f52,f53,f54,f55,f56,f57"
        ]
        let path = "/api/qt/stock/kline/get"
        do {
            let points = try await eastmoney.fetch(
                marketRequest(host: "push2his.eastmoney.com", path: path, parameters: parameters)
            ) { data in
                try await kernel.readEastmoneyDailyTurnover(data, quoteId: quoteId)
            }
            return (points, .eastmoney)
        } catch {
            try Task.checkCancellation()
            let points = try await eastmoney.fetch(
                marketRequest(host: "push2delay.eastmoney.com", path: path, parameters: parameters)
            ) { data in
                try await kernel.readEastmoneyDailyTurnover(data, quoteId: quoteId)
            }
            return (points, .eastmoneyMirror)
        }
    }

    private func tencentDailyTurnover(_ quoteId: String, kernel: PortfolioKernel) async throws -> [MarketTurnoverHistory.Point] {
        guard let symbol = Self.tencentSymbol(for: quoteId) else {
            throw MobileError.message("无法识别沪深 A 股指数")
        }
        var request = marketRequest(host: "web.ifzq.gtimg.cn", path: "/appstock/app/day/query",
                                    parameters: ["code": symbol])
        request.setValue("https://gu.qq.com/", forHTTPHeaderField: "Referer")
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw MobileError.message("腾讯历史成交额暂不可用")
        }
        return try await kernel.readTencentMarketTurnover(data, symbol: symbol)
    }

    private func marketRequest(host: String, path: String, parameters: [String: String]) -> URLRequest {
        var components = URLComponents()
        components.scheme = "https"
        components.host = host
        components.path = path
        components.queryItems = parameters.sorted(by: { $0.key < $1.key }).map {
            URLQueryItem(name: $0.key, value: $0.value)
        }
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: ",", with: "%2C")
        var request = URLRequest(url: components.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue("https://quote.eastmoney.com/", forHTTPHeaderField: "Referer")
        return request
    }

    func searchStocks(_ query: String, kernel: PortfolioKernel) async throws -> [StockSearchResult] {
        let url = try await kernel.stockSearchURL(query)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue("https://quote.eastmoney.com/", forHTTPHeaderField: "Referer")
        return try await eastmoney.fetch(request) { data in
            try await kernel.readStockSearch(data)
        }
    }

    func fetch(_ stocks: [Portfolio.Stock], kernel: PortfolioKernel) async throws -> [MarketQuote] {
        let targets = stocks.map {
            MarketQuoteTarget(quoteId: $0.id, code: $0.code, name: $0.name, market: $0.market)
        }
        return try await fetch(targets, kernel: kernel)
    }

    func fetch(_ stocks: [MarketQuoteTarget], kernel: PortfolioKernel) async throws -> [MarketQuote] {
        var quotes: [MarketQuote] = []
        var lastError: Error?
        for start in stride(from: 0, to: stocks.count, by: 50) {
            var missing = Array(stocks[start..<min(start + 50, stocks.count)])
            for source in QuoteSource.allCases {
                guard !missing.isEmpty else { break }
                do {
                    let received = try await fetch(source, for: missing, kernel: kernel)
                    let wanted = Set(missing.map(\.id))
                    var receivedIDs: Set<String> = []
                    for quote in received {
                        guard let latest = quote.latest, latest.isFinite, latest > 0,
                              wanted.contains(quote.quoteId),
                              receivedIDs.insert(quote.quoteId).inserted else { continue }
                        quotes.append(quote)
                    }
                    missing.removeAll { receivedIDs.contains($0.id) }
                } catch {
                    try Task.checkCancellation()
                    lastError = error
                }
            }
        }

        if quotes.isEmpty && !stocks.isEmpty {
            throw lastError ?? MobileError.message("行情源暂未返回报价")
        }
        return quotes
    }

    private func fetch(_ source: QuoteSource, for stocks: [MarketQuoteTarget],
                       kernel: PortfolioKernel) async throws -> [MarketQuote] {
        switch source {
        case .eastmoney, .eastmoneyMirror:
            let host = source == .eastmoney ? "push2.eastmoney.com" : "push2delay.eastmoney.com"
            var url = URLComponents()
            url.scheme = "https"
            url.host = host
            url.path = "/api/qt/ulist.np/get"
            let fields = try await kernel.eastmoneyQuoteFields()
            url.queryItems = [
                URLQueryItem(name: "secids", value: stocks.map(\.id).joined(separator: ",")),
                URLQueryItem(name: "fields", value: fields)
            ]
            url.percentEncodedQuery = url.percentEncodedQuery?.replacingOccurrences(of: ",", with: "%2C")
            guard let endpoint = url.url else {
                throw MobileError.message("无法构建东方财富行情请求")
            }
            var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
            request.setValue("https://quote.eastmoney.com/", forHTTPHeaderField: "Referer")
            let requested = Set(stocks.map(\.id))
            return try await eastmoney.fetch(request) { data in
                let quotes = try await kernel.readEastmoneyQuotes(data, source: source)
                let usable = quotes.contains { quote in
                    guard let latest = quote.latest, latest.isFinite, latest > 0 else { return false }
                    return requested.contains(quote.quoteId)
                }
                guard usable else {
                    throw MobileError.message("东方财富未返回有效报价")
                }
                return quotes
            }
        case .tencent:
            return try await getTencentQuotes(stocks, kernel: kernel)
        }
    }

    private func data(from url: URL, source: QuoteSource, timeout: TimeInterval) async throws -> Data {
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw MobileError.message("\(source.title)暂时无法连接")
        }
        return data
    }

    static func tencentSymbol(for quoteID: String) -> String? {
        if let index = Self.tencentIndices[quoteID.uppercased()] { return index }
        let parts = quoteID.split(separator: ".", maxSplits: 1)
        guard parts.count == 2,
              parts[1].wholeMatch(of: /[a-zA-Z0-9.\-]{1,24}/) != nil else { return nil }
        let code = parts[1]
        switch parts[0] {
        case "1": return "sh\(code)"
        case "0":
            if code.hasPrefix("4") || code.hasPrefix("8") || code.hasPrefix("92") { return "bj\(code)" }
            return "sz\(code)"
        case "116": return "hk\(code)"
        case "105", "106", "107": return "us\(code.uppercased())"
        default: return nil
        }
    }

    private func getTencentQuotes(_ stocks: [MarketQuoteTarget], kernel: PortfolioKernel) async throws -> [MarketQuote] {
        var requested: [String: [MarketQuoteTarget]] = [:]
        for stock in stocks {
            guard let symbol = Self.tencentSymbol(for: stock.quoteId) else { continue }
            requested[symbol, default: []].append(stock)
        }
        if requested.isEmpty { return [] }
        let symbols = requested.keys.sorted().joined(separator: ",")
        let url = URL(string: "https://qt.gtimg.cn/q=" + symbols)!
        let data = try await data(from: url, source: .tencent, timeout: 12)
        let gbk = String.Encoding(
            rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))
        )
        guard let text = String(data: data, encoding: gbk) ?? String(data: data, encoding: .utf8) else {
            throw MobileError.message("腾讯行情返回了无法读取的数据")
        }

        let bySymbol = Dictionary(requested.map { ($0.key.lowercased(), $0.value) }, uniquingKeysWith: +)
        let iso = ISO8601DateFormatter()
        let payload = text.matches(of: /v_([a-zA-Z0-9.\-]+)="([^"]*)"/).flatMap { match -> [TencentQuote] in
            let symbol = match.1.lowercased()
            guard let stocks = bySymbol[symbol] else { return [] }
            let fields = match.2.split(separator: "~", omittingEmptySubsequences: false).map { String($0) }
            guard fields.count > 32 else { return [] }
            return stocks.map { stock in
                let market = stock.market ?? (symbol.hasPrefix("us") ? "US" : symbol.hasPrefix("hk") ? "HK" : "CN")
                return TencentQuote(
                    quoteId: stock.id, code: stock.code, name: stock.name, fields: fields,
                    dataAt: tradeTime(fields[30], market: market).map(iso.string(from:))
                )
            }
        }
        return try await kernel.readTencentQuotes(payload)
    }

    private func tradeTime(_ string: String, market: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: market == "US" ? "America/New_York" : "Asia/Shanghai")
        let value = string.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: "T", with: " ")
        formatter.dateFormat = value.count == 14 ? "yyyyMMddHHmmss" : "yyyy-MM-dd HH:mm:ss"
        return formatter.date(from: value)
    }
}
