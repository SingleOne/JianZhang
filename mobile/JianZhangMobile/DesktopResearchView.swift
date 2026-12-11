import SwiftUI

struct DesktopResearchView: View {
    let store: PortfolioStore
    let page: ResearchPage
    @State private var query = ""
    @State private var limit = 40

    var body: some View {
        List {
            if let list = store.research?.list(page) {
                Section {
                    LabeledContent("数据日期", value: list.date)
                    LabeledContent("生成时间", value: timestamp(list.generatedAt))
                    LabeledContent("结果", value: list.rows.count.formatted() + " 只")
                } footer: {
                    if let basis = list.basis { Text(basis).font(.footnote) }
                }
                let matching = rows(list)
                Section {
                    if matching.isEmpty {
                        Text(query.isEmpty ? "这次没有匹配的股票" : "未找到匹配的股票")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(matching.prefix(limit)) { row in
                        let route = store.portfolio?.stocks.contains(where: { $0.id == row.id }) == true
                            ? PortfolioView.Route.detail(row.id)
                            : .preview(.init(quoteId: row.id, code: row.code, name: row.name,
                                             marketLabel: "A 股", market: "CN", instrumentType: "stock"))
                        NavigationLink(value: route) {
                            resultRow(row)
                        }
                    }
                    if matching.count > limit {
                        Button("显示更多") { limit += 40 }
                    }
                }
            } else {
                ContentUnavailableView {
                    Label("暂无同步结果", systemImage: page.icon)
                } description: {
                    Text("在桌面更新「\(page.title)」后上传 Gist，再下拉同步。")
                }
            }
        }
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "股票名称、代码")
        .onChange(of: query) { _, _ in limit = 40 }
        .refreshable { await store.synchronizeLedger() }
    }

    private func rows(_ list: MobileResearch.ResultList) -> [MobileResearch.Row] {
        let value = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return list.rows }
        return list.rows.filter { row in
            [row.name, row.code, row.context ?? "", (row.tags ?? []).joined(separator: " ")]
                .contains { $0.localizedStandardContains(value) }
        }
    }

    private func resultRow(_ row: MobileResearch.Row) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(row.rank.map { "\($0). \(row.name)" } ?? row.name).font(.headline)
            Text([row.code, row.context].compactMap { $0 }.joined(separator: " · "))
                .font(.footnote)
                .foregroundStyle(.secondary)
            if let tags = row.tags, !tags.isEmpty {
                Text(tags.joined(separator: " · ")).font(.footnote)
            }
            ForEach(row.metrics) { metric in
                LabeledContent(metric.label) {
                    Text(metric.display).foregroundStyle(metric.signed == true ? direction(metric.value) : Color.primary)
                }
                .font(.footnote)
            }
        }
        .padding(.vertical, 3)
        .monospacedDigit()
    }
}

struct SyncedCompanyReportsView: View {
    let stock: Portfolio.Stock
    let store: PortfolioStore

    var body: some View {
        List {
            let rows = store.research?.reports[stock.id] ?? []
            if rows.isEmpty {
                ContentUnavailableView {
                    Label("暂无财报摘要", systemImage: "doc.text")
                } description: {
                    Text("在桌面生成这只股票的财报摘要并上传 Gist，再下拉同步。")
                }
            } else {
                ForEach(rows) { report in
                    NavigationLink {
                        reportPage(report)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(report.title).font(.headline)
                            Text(report.publishedAt ?? timestamp(report.generatedAt))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .navigationTitle("财报摘要")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.synchronizeLedger() }
    }

    private func reportPage(_ report: MobileResearch.Report) -> some View {
        List {
            Section {
                Text(report.title).font(.headline)
                if let published = report.publishedAt {
                    LabeledContent("披露日期", value: published)
                }
                LabeledContent("摘要生成", value: timestamp(report.generatedAt))
                if let url = report.url { Link("查看公告原文", destination: url) }
            }
            ForEach(report.sections) { section in
                Section(section.title) {
                    Text(section.content)
                        .textSelection(.enabled)
                }
            }
        }
        .navigationTitle("财报摘要")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct SyncedCorporateActionsView: View {
    let stock: Portfolio.Stock
    let store: PortfolioStore

    var body: some View {
        List {
            if let list = store.research?.actions[stock.id], !list.rows.isEmpty {
                if !list.fetchedAt.isEmpty {
                    LabeledContent("桌面查询时间", value: timestamp(list.fetchedAt))
                        .font(.footnote)
                }
                ForEach(list.rows) { action in
                    NavigationLink {
                        actionPage(action)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(action.title).font(.headline)
                            Text([action.type, action.status, action.announcementDate]
                                .filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            } else {
                ContentUnavailableView {
                    Label("暂无公司行动记录", systemImage: "calendar.badge.clock")
                } description: {
                    Text("在桌面查看这只股票的公司行动并上传 Gist，再下拉同步。")
                }
            }
        }
        .navigationTitle("公司行动")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.synchronizeLedger() }
    }

    private func actionPage(_ action: MobileResearch.Action) -> some View {
        List {
            Section {
                Text(action.title).font(.headline)
                LabeledContent("类型", value: action.type)
                LabeledContent("状态", value: action.status)
                if let value = action.account { LabeledContent("账户", value: value) }
                if let value = action.terms { LabeledContent("行动条款", value: value) }
                if !action.announcementDate.isEmpty {
                    LabeledContent("公告日", value: action.announcementDate)
                }
                if let value = action.exDate { LabeledContent("除权除息日", value: value) }
                if let value = action.recordDate { LabeledContent("股权登记日", value: value) }
                if let value = action.payableDate { LabeledContent("派息日", value: value) }
                if let value = action.effectiveDate { LabeledContent("生效日", value: value) }
                if let value = action.electionDeadline { LabeledContent("申报截止", value: value) }
                if let warning = action.warning, !warning.isEmpty {
                    Text(warning).font(.footnote).foregroundStyle(.secondary)
                }
                if let url = action.url {
                    Link(action.source.map { "查看原文 · " + $0 } ?? "查看公告原文", destination: url)
                }
            }
        }
        .navigationTitle("公司行动详情")
        .navigationBarTitleDisplayMode(.inline)
    }
}
