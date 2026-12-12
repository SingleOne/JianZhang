import Foundation

enum ResearchPage: String, Hashable, CaseIterable {
    case fundamental, dividend

    var title: String {
        switch self {
        case .fundamental: "基本面初筛"
        case .dividend: "分红融资榜"
        }
    }

    var categoryTitle: String { self == .fundamental ? "行业" : "交易所" }

    func category(for row: MobileResearch.Row) -> String? {
        switch self {
        case .fundamental: row.context
        case .dividend: row.exchange
        }
    }

    var icon: String {
        switch self {
        case .fundamental: "line.3.horizontal.decrease.circle"
        case .dividend: "trophy"
        }
    }
}

struct MobileResearch: Decodable {
    struct Metric: Decodable, Identifiable {
        let label: String
        let value: Double?
        let unit: String?
        let signed: Bool?

        var id: String { label }

        var display: String {
            guard let value else { return "--" }
            switch unit {
            case "percent":
                if signed == true { return percent(value) }
                return (value / 100).formatted(.percent.precision(.fractionLength(2)))
            case "hundredMillion":
                return value.formatted(.number.precision(.fractionLength(2))) + " 亿元"
            default:
                return value.formatted(.number.precision(.fractionLength(0...2)))
            }
        }
    }

    struct Row: Decodable, Identifiable {
        let quoteId: String
        let code: String
        let name: String
        let context: String?
        let rank: Int?
        let metrics: [Metric]

        var id: String { quoteId }

        var exchange: String {
            if quoteId.hasPrefix("1.") { return "上交所" }
            if code.hasPrefix("4") || code.hasPrefix("8") || code.hasPrefix("92") { return "北交所" }
            return "深交所"
        }

        func metric(_ label: String) -> Double? {
            metrics.first { $0.label == label }?.value
        }
    }

    struct ResultList: Decodable {
        let date: String
        let generatedAt: String
        let basis: String?
        let rows: [Row]
    }

    struct Report: Decodable, Identifiable {
        struct Section: Decodable, Identifiable {
            let title: String
            let content: String

            var id: String { title }
        }

        let id: String
        let title: String
        let publishedAt: String?
        let generatedAt: String
        let url: URL?
        let sections: [Section]
    }

    struct Action: Decodable, Identifiable {
        let id: String
        let title: String
        let type: String
        let status: String
        let announcementDate: String
        let exDate: String?
        let payableDate: String?
        let effectiveDate: String?
        let recordDate: String?
        let electionDeadline: String?
        let account: String?
        let terms: String?
        let source: String?
        let url: URL?
        let warning: String?
    }

    struct ActionList: Decodable {
        let fetchedAt: String
        let rows: [Action]
    }

    let fundamental: ResultList?
    let dividend: ResultList?
    let reports: [String: [Report]]
    let actions: [String: ActionList]

    func list(_ page: ResearchPage) -> ResultList? {
        switch page {
        case .fundamental: fundamental
        case .dividend: dividend
        }
    }
}

struct StockFundsFlow: Decodable, Sendable {
    struct Point: Decodable, Sendable {
        let time: String
        let main: Double
        let superLarge: Double
        let large: Double
        let medium: Double
        let small: Double
    }

    let tradingDate: String
    let points: [Point]
}

struct MobileBackup: Decodable {
    let ledger: String
    let research: String
}
