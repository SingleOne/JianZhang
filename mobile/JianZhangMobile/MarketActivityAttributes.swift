import ActivityKit
import Foundation

struct MarketActivityAttributes: ActivityAttributes {
    enum Display: String, CaseIterable, Codable, Sendable {
        case todayProfit, stock

        var title: String {
            switch self {
            case .todayProfit: "今日收益"
            case .stock: "个股行情"
            }
        }
    }

    struct ContentState: Codable, Hashable, Sendable {
        let display: Display
        let quoteId: String?
        let name: String?
        let code: String?
        let currency: String
        let value: Double?
        let change: Double?
        let percent: Double?
        let dataAt: Date?

        var title: String { name ?? display.title }
        var isProfit: Bool { display == .todayProfit }
        var directionValue: Double? { isProfit ? value : percent ?? change }
        var quoteExpiresAt: Date? { dataAt?.addingTimeInterval(3 * 60) }

        var valueText: String {
            guard let value else { return "--" }
            let format = CurrencyFormat(code: currency)
            if isProfit {
                return signed(value, text: value.formatted(format.precision(.fractionLength(2))))
            }
            return value.formatted(format.precision(.fractionLength(2...4)))
        }

        var percentageText: String {
            guard let percent else { return "--" }
            return (percent / 100).formatted(.percent.precision(.fractionLength(2)).sign(strategy: .always(includingZero: false)))
        }

        var changeText: String? {
            change.map {
                signed($0, text: $0.formatted(CurrencyFormat(code: currency).precision(.fractionLength(2...4))))
            }
        }

        private func signed(_ value: Double, text: String) -> String {
            value > 0 ? "+" + text : text
        }

        var link: URL? {
            var components = URLComponents()
            components.scheme = "jianzhang-mobile"
            components.host = "live"
            if let quoteId {
                components.queryItems = [URLQueryItem(name: "stock", value: quoteId)]
            }
            return components.url
        }
    }
}

private typealias CurrencyFormat = FloatingPointFormatStyle<Double>.Currency
