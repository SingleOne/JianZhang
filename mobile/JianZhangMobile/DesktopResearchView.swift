import SwiftUI

struct DesktopResearchView: View {
    let store: PortfolioStore
    let page: ResearchPage
    @State private var query = ""
    @State private var filters = ResearchFilters()
    @State private var limit = 40

    var body: some View {
        List {
            if let list = store.research?.list(page) {
                let matching = filters.results(list.rows, page: page, query: query)
                Section {
                    LabeledContent("数据日期", value: list.date)
                    LabeledContent("生成时间", value: timestamp(list.generatedAt))
                    LabeledContent("结果", value: "\(matching.count.formatted()) / \(list.rows.count.formatted()) 只")
                } footer: {
                    if let basis = list.basis { Text(basis).font(.footnote) }
                }
                if !list.rows.isEmpty {
                    ResearchFilterControls(page: page, list: list, filters: $filters)
                }

                Section {
                    if matching.isEmpty {
                        Text(list.rows.isEmpty ? "本期暂无入选股票" : "未找到匹配的股票")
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
        .onChange(of: filters) { _, _ in limit = 40 }
        .refreshable { await store.synchronizeLedger() }
    }

    private func resultRow(_ row: MobileResearch.Row) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(row.rank.map { "\($0). \(row.name)" } ?? row.name)
                    .font(.headline)
                    .layoutPriority(1)
                Spacer(minLength: 0)
                Text([row.code, page.category(for: row)].compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.trailing)
            }
            ForEach(row.metrics) { metric in
                ResearchMetricRow(metric: metric)
                    .font(.footnote)
            }
        }
        .padding(.vertical, 3)
        .monospacedDigit()
    }
}

private struct ResearchFilters: Equatable {
    enum Sort: Hashable {
        case snapshot, code, metric(String)
    }

    var category: String?
    var minimumMetric: String?
    var minimumText = ""
    var sort = Sort.snapshot
    var ascending = false

    var minimum: Double? {
        let separator = Locale.current.decimalSeparator ?? "."
        let raw = minimumText.trimmingCharacters(in: .whitespacesAndNewlines)
        return Double(raw.replacingOccurrences(of: separator, with: ".")).flatMap { $0.isFinite ? $0 : nil }
    }

    func results(_ rows: [MobileResearch.Row], page: ResearchPage, query: String) -> [MobileResearch.Row] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let lowerBound = minimum
        let filtered = rows.filter { row in
            let group = page.category(for: row)
            guard category == nil || category == group else { return false }
            if !search.isEmpty &&
                ![row.name, row.code, group ?? ""].contains(where: { $0.localizedStandardContains(search) }) {
                return false
            }
            if let minimumMetric, let lowerBound {
                return row.metric(minimumMetric).map { $0 >= lowerBound } ?? false
            }
            return true
        }
        switch sort {
        case .snapshot:
            return filtered
        case .code:
            return filtered.sorted { ascending ? $0.code < $1.code : $0.code > $1.code }
        case .metric(let label):
            return filtered.sorted { left, right in
                let lhs = left.metric(label)
                let rhs = right.metric(label)
                if let lhs, let rhs, lhs != rhs { return ascending ? lhs < rhs : lhs > rhs }
                if (lhs == nil) != (rhs == nil) { return lhs != nil }
                return left.code < right.code
            }
        }
    }
}

private struct ResearchFilterControls: View {
    let page: ResearchPage
    let list: MobileResearch.ResultList
    @Binding var filters: ResearchFilters

    var body: some View {
        let categories = Set(list.rows.compactMap { page.category(for: $0) }).sorted {
            $0.localizedStandardCompare($1) == .orderedAscending
        }
        let metrics = list.rows.first?.metrics.map(\.label) ?? []
        Section("筛选与排序") {
            if !categories.isEmpty {
                Picker(page.categoryTitle, selection: $filters.category) {
                    Text("全部").tag(String?.none)
                    ForEach(categories, id: \.self) { category in
                        Text(category).tag(Optional(category))
                    }
                }
            }

            if !metrics.isEmpty {
                Picker("指标下限", selection: $filters.minimumMetric) {
                    Text("不限").tag(String?.none)
                    ForEach(metrics, id: \.self) { metric in
                        Text(metric).tag(Optional(metric))
                    }
                }
                .onChange(of: filters.minimumMetric) { _, _ in filters.minimumText = "" }

                if let metric = filters.minimumMetric {
                    TextField("输入\(metric)下限", text: $filters.minimumText)
                        .keyboardType(.numbersAndPunctuation)
                    if !filters.minimumText.isEmpty && filters.minimum == nil {
                        Text("请输入有效数值")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Picker("排序依据", selection: $filters.sort) {
                Text("桌面顺序").tag(ResearchFilters.Sort.snapshot)
                Text("股票代码").tag(ResearchFilters.Sort.code)
                ForEach(metrics, id: \.self) { metric in
                    Text(metric).tag(ResearchFilters.Sort.metric(metric))
                }
            }
            if filters.sort != .snapshot {
                Picker("排序方向", selection: $filters.ascending) {
                    Text("从高到低").tag(false)
                    Text("从低到高").tag(true)
                }
                .pickerStyle(.segmented)
            }

            if filters != ResearchFilters() {
                Button("重置筛选与排序") { filters = ResearchFilters() }
            }
        }
    }
}

struct StockResearchHighlights: View {
    let research: MobileResearch?
    let quoteId: String

    var body: some View {
        ForEach(ResearchPage.allCases, id: \.self) { page in
            if let list = research?.list(page), let row = list.rows.first(where: { $0.id == quoteId }) {
                Section(page.title) {
                    LabeledContent("数据日期", value: list.date)
                    if let category = page.category(for: row) {
                        LabeledContent(page.categoryTitle, value: category)
                    }
                    if let rank = row.rank {
                        LabeledContent("质量评分排名", value: rank.formatted())
                    }
                    ForEach(row.metrics) { metric in
                        ResearchMetricRow(metric: metric)
                    }
                }
            }
        }
    }
}

private struct ResearchMetricRow: View {
    let metric: MobileResearch.Metric

    var body: some View {
        LabeledContent(metric.label) {
            Text(metric.display)
                .foregroundStyle(metric.signed == true ? direction(metric.value) : Color.primary)
        }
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
