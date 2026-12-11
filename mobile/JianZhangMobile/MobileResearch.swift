import Foundation

enum ResearchPage: String, Hashable {
    case scan, fundamental, dividend

    var title: String {
        switch self {
        case .scan: "收盘扫描"
        case .fundamental: "基本面初筛"
        case .dividend: "分红融资榜"
        }
    }

    var icon: String {
        switch self {
        case .scan: "waveform.path.ecg"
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
            case "multiple":
                return value.formatted(.number.precision(.fractionLength(2))) + " 倍"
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
        let tags: [String]?
        let rank: Int?
        let metrics: [Metric]

        var id: String { quoteId }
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

    let scan: ResultList?
    let fundamental: ResultList?
    let dividend: ResultList?
    let reports: [String: [Report]]
    let actions: [String: ActionList]

    func list(_ page: ResearchPage) -> ResultList? {
        switch page {
        case .scan: scan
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
