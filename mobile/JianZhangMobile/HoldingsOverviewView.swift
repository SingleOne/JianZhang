import SwiftUI

struct HoldingsOverviewView<Header: View>: View {
    let store: PortfolioStore
    let connectLedger: () -> Void
    let openStockRoute: (PortfolioView.Route) -> Void
    @ViewBuilder let header: () -> Header

    var body: some View {
        List {
            Section {
                header()
                    .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
            .listSectionSeparator(.hidden)

            if let portfolio = store.portfolio {
                Section {
                    NavigationLink(value: PortfolioView.Route.profitCalendar) {
                        Label("收益日历", systemImage: "calendar")
                    }
                }
                let holdings = portfolio.holdings
                if holdings.isEmpty {
                    ContentUnavailableView("暂无持仓", systemImage: "chart.pie")
                } else {
                    totals(portfolio.summary, stockCount: holdings.count)

                    Section("个股持仓") {
                        ForEach(holdings) { stock in
                            NavigationLink(value: PortfolioView.Route.detail(stock.id)) {
                                holdingRow(stock)
                            }
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                StockSwipeActions(stockID: stock.id, open: openStockRoute)
                            }
                        }
                    }
                }
            } else {
                PortfolioLedgerPrompt(connect: connectLedger)
            }
        }
        .listStyle(.insetGrouped)
        .monospacedDigit()
        .navigationTitle("持仓")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refreshManually(syncLedger: true) }
    }

    private func totals(_ summary: Portfolio.Summary, stockCount: Int) -> some View {
        Section {
            LabeledContent("持仓股票", value: stockCount.formatted() + " 只")
            LabeledContent("持仓市值", value: amount(summary.marketValue, currency: "CNY"))
            LabeledContent("持仓成本", value: amount(summary.costBasis, currency: "CNY"))
        } header: {
            Text("持仓合计")
        } footer: {
            if summary.unconvertedPositionCount > 0 {
                Text("部分持仓缺少行情或折算数据，金额仅统计可计价部分。")
                    .font(.footnote)
            }
        }
    }

    private func holdingRow(_ stock: Portfolio.Stock) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(stock.name).font(.headline)
                Text(stock.code + (stock.market.map { " · " + $0 } ?? ""))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            if let position = stock.position {
                HoldingSummary(position: position, metrics: stock.metrics)
            }
        }
        .padding(.vertical, 4)
    }
}
