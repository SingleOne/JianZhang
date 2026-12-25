import Foundation

enum StockChartPeriod: String, CaseIterable, Encodable, Sendable {
    case intraday, daily, weekly, monthly

    var title: String {
        switch self {
        case .intraday: "分时"
        case .daily: "日 K"
        case .weekly: "周 K"
        case .monthly: "月 K"
        }
    }

    var eastmoneyPeriod: String {
        switch self {
        case .intraday: "5"
        case .daily: "101"
        case .weekly: "102"
        case .monthly: "103"
        }
    }

    var tencentPeriod: String {
        switch self {
        case .intraday: "m1"
        case .daily: "day"
        case .weekly: "week"
        case .monthly: "month"
        }
    }

    var limit: Int {
        switch self {
        case .intraday: 120
        case .daily: 60
        case .weekly: 52
        case .monthly: 48
        }
    }
}

enum StockChartAdjustment: String, Codable, CaseIterable, Sendable {
    case forward, backward, none

    var title: String {
        switch self {
        case .forward: "前复权"
        case .backward: "后复权"
        case .none: "不复权"
        }
    }

    var eastmoneyValue: String {
        switch self {
        case .forward: "1"
        case .backward: "2"
        case .none: "0"
        }
    }

    var tencentValue: String {
        switch self {
        case .forward: "qfq"
        case .backward: "hfq"
        case .none: ""
        }
    }
}

struct StockChartRequest: Encodable, Hashable, Sendable {
    let quoteId: String
    let period: StockChartPeriod
    let adjustment: StockChartAdjustment
    var historyLimit: Int? = nil
}

struct StockChartData: Decodable, Sendable {
    struct Bar: Codable, Identifiable, Sendable {
        let x: Int
        let time: String
        let open: Double
        let close: Double
        let high: Double
        let low: Double
        let volume: Double
        let averagePrice: Double?

        var id: Int { x }
    }

    struct Tick: Decodable, Sendable {
        let x: Int
        let title: String
    }

    let quoteId: String
    let source: QuoteSource
    let tradingDate: String
    let adjustment: StockChartAdjustment
    let previousClose: Double?
    let intervalMinutes: Int?
    let bars: [Bar]
    let axis: [Tick]
    let lastX: Int

    // Only use a quote from the last plotted minute, excluding stale and after-hours quotes.
    func quoteAtLastMinute(_ quote: MarketQuote?) -> MarketQuote? {
        guard let quote, let date = parseQuoteDate(quote.dataAt), let last = bars.last,
              let zone = TimeZone(identifier: quote.market == "US" ? "America/New_York" : "Asia/Shanghai")
        else { return nil }
        let local = date.formatted(Date.ISO8601FormatStyle(dateTimeSeparator: .space, timeZone: zone))
        return local.prefix(16) == last.time ? quote : nil
    }
}

struct StockChartEndpoint: Sendable {
    enum Feed: String, Sendable {
        case eastmoneyTrend, eastmoneyKline, eastmoneyFiveMinute, tencentKline, tencentMinute
    }

    let url: URL
    let feed: Feed
    let source: QuoteSource
    var symbol = ""
}

extension QuoteClient {
    func fetchChart(_ chart: StockChartRequest, calendar: String, kernel: PortfolioKernel) async throws -> StockChartData {
        for endpoint in chartEndpoints(chart) {
            try Task.checkCancellation()
            do {
                var request = URLRequest(url: endpoint.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 7)
                request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
                request.setValue(endpoint.source == .tencent ? "https://gu.qq.com/" : "https://quote.eastmoney.com/",
                                 forHTTPHeaderField: "Referer")
                if endpoint.source != .tencent {
                    return try await eastmoney.fetch(request) { data in
                        let result = try await kernel.readStockChart(data, chart: chart, endpoint: endpoint, calendar: calendar)
                        guard !result.bars.isEmpty else {
                            throw MobileError.message("东方财富未返回图表数据")
                        }
                        return result
                    }
                }
                let (data, response) = try await session.data(for: request)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { continue }
                return try await kernel.readStockChart(data, chart: chart, endpoint: endpoint, calendar: calendar)
            } catch {
                try Task.checkCancellation()
            }
        }
        throw MobileError.message("\(chart.period.title)行情暂不可用，请重试")
    }

    private func chartEndpoints(_ chart: StockChartRequest) -> [StockChartEndpoint] {
        let delay = "push2delay.eastmoney.com"
        let market = chart.quoteId.split(separator: ".", maxSplits: 1).first
        let isUS = market == "105" || market == "106" || market == "107" ||
            ["100.DJIA", "100.NDX", "100.SPX"].contains(chart.quoteId.uppercased())
        let isHK = market == "116" || ["100.HSI", "124.HSTECH", "100.HSCEI"].contains(chart.quoteId.uppercased())

        if chart.period == .intraday {
            return [
                eastmoneyTrend(chart, host: "push2.eastmoney.com", source: .eastmoney),
                eastmoneyTrend(chart, host: delay, source: .eastmoneyMirror)
            ] + tencentEndpoints(chart, foreignTrend: isUS || isHK) + [
                eastmoneyKline(chart, host: "push2his.eastmoney.com", source: .eastmoney),
                eastmoneyKline(chart, host: delay, source: .eastmoneyMirror)
            ]
        }

        let primary = [
            eastmoneyKline(chart, host: "push2his.eastmoney.com", source: .eastmoney),
            eastmoneyKline(chart, host: delay, source: .eastmoneyMirror)
        ]
        return isUS ? primary : primary + tencentEndpoints(chart, foreignTrend: false)
    }

    private func eastmoneyTrend(_ chart: StockChartRequest, host: String, source: QuoteSource) -> StockChartEndpoint {
        let url = chartURL(host, path: "/api/qt/stock/trends2/get", parameters: [
            "secid": chart.quoteId, "ndays": "1", "iscr": "1", "iscca": "0",
            "fields1": "f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13",
            "fields2": "f51,f52,f53,f54,f55,f56,f57,f58"
        ])
        return StockChartEndpoint(url: url, feed: .eastmoneyTrend, source: source)
    }

    private func eastmoneyKline(_ chart: StockChartRequest, host: String, source: QuoteSource) -> StockChartEndpoint {
        let url = chartURL(host, path: "/api/qt/stock/kline/get", parameters: [
            "secid": chart.quoteId, "klt": chart.period.eastmoneyPeriod, "fqt": chart.adjustment.eastmoneyValue,
            "lmt": String(chart.historyLimit ?? chart.period.limit), "end": "20500101",
            "fields1": "f1,f2,f3,f4,f5,f6", "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"
        ])
        return StockChartEndpoint(url: url, feed: chart.period == .intraday ? .eastmoneyFiveMinute : .eastmoneyKline,
                                  source: source)
    }

    private func tencentEndpoints(_ chart: StockChartRequest, foreignTrend: Bool) -> [StockChartEndpoint] {
        guard let symbol = Self.tencentSymbol(for: chart.quoteId) else { return [] }
        if foreignTrend {
            let url = chartURL("web.ifzq.gtimg.cn", path: "/appstock/app/minute/query", parameters: ["code": symbol])
            return [StockChartEndpoint(url: url, feed: .tencentMinute, source: .tencent, symbol: symbol)]
        }

        let minute = chart.period == .intraday
        let parameter = minute ? "\(symbol),m1,,480"
            : "\(symbol),\(chart.period.tencentPeriod),,,\(chart.historyLimit ?? chart.period.limit),\(chart.adjustment.tencentValue)"
        let path = minute ? "/appstock/app/kline/mkline" : "/appstock/app/fqkline/get"
        return ["ifzq.gtimg.cn", "web.ifzq.gtimg.cn"].map { host in
            StockChartEndpoint(url: chartURL(host, path: path, parameters: ["param": parameter]),
                               feed: .tencentKline, source: .tencent, symbol: symbol)
        }
    }

    private func chartURL(_ host: String, path: String, parameters: [String: String]) -> URL {
        var components = URLComponents()
        components.scheme = "https"
        components.host = host
        components.path = path
        components.queryItems = parameters.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        return components.url!
    }
}
