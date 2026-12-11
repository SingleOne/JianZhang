import SwiftUI

struct TradeEntryView: View {
    @Environment(\.dismiss) private var dismiss
    let stock: Portfolio.Stock
    let store: PortfolioStore
    var editing: Portfolio.LedgerTrade? = nil
    @State private var accountId = ""
    @State private var side = TradeDraft.Side.buy
    @State private var purpose = TradeDraft.Purpose.t
    @State private var batchId = ""
    @State private var price = ""
    @State private var quantity = ""
    @State private var fees = ""
    @State private var tradedAt = Date()
    @State private var note = ""
    @State private var failure: String?
    @State private var saving = false
    @State private var initialDate: Date?

    private var marketTimeZone: TimeZone {
        let identifier = stock.market == "US" ? "America/New_York" : "Asia/Shanghai"
        return TimeZone(identifier: identifier)!
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("成交") {
                    if let editing {
                        LabeledContent("账户", value: editing.trade.accountName)
                        LabeledContent("用途", value: editing.allocations.map(\.title).joined(separator: "、"))
                    } else {
                        Picker("账户", selection: $accountId) {
                            ForEach(stock.tradeAccounts) { account in
                                Text(account.name).tag(account.id)
                            }
                        }
                    }
                    Picker("方向", selection: $side) {
                        ForEach(TradeDraft.Side.allCases, id: \.self) { side in
                            Text(side.title).tag(side)
                        }
                    }
                    .pickerStyle(.segmented)
                    .disabled(editing?.sideLocked == true)
                    if editing == nil {
                        Picker("用途", selection: $purpose) {
                            ForEach(TradeDraft.Purpose.allCases, id: \.self) { item in
                                Text(item.title).tag(item)
                            }
                        }
                        if purpose == .t {
                            if stock.tBatches.isEmpty {
                                LabeledContent("批次", value: side == .buy ? "新建正 T" : "新建反 T")
                            } else {
                                Picker("批次", selection: $batchId) {
                                    ForEach(stock.tBatches) { batch in
                                        Text("\(batch.direction == .reverse ? "反 T" : "正 T") #\(batch.sequence)").tag(batch.id)
                                    }
                                }
                            }
                        }
                    }
                    DatePicker("成交时间", selection: $tradedAt, in: ...Date())
                        .environment(\.timeZone, marketTimeZone)
                }
                Section("价格与费用") {
                    TextField("成交价", text: $price).keyboardType(.decimalPad)
                    if editing?.quantityLocked == true {
                        LabeledContent("股数", value: editing?.trade.quantity.formatted() ?? "")
                    } else {
                        Stepper {
                            TextField("股数", text: $quantity).keyboardType(.numberPad)
                        } onIncrement: {
                            let (next, overflow) = (Int(quantity) ?? 0).addingReportingOverflow(quantityStep)
                            if !overflow { quantity = String(next) }
                        } onDecrement: {
                            quantity = String(max(quantityStep * 2, Int(quantity) ?? 0) - quantityStep)
                        }
                    }
                    TextField("实际费用，零费用填 0", text: $fees).keyboardType(.decimalPad)
                    TextField("备注（选填）", text: $note)
                }
                if let failure {
                    Text(failure).font(.footnote).foregroundStyle(.secondary)
                }
            }
            .navigationTitle(editing == nil ? "记录 \(stock.code) 成交" : "修改成交")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }.disabled(saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "保存中…" : "保存") { save() }
                        .disabled(saving || (editing == nil && accountId.isEmpty))
                }
            }
            .interactiveDismissDisabled(saving)
            .onAppear(perform: loadInitialValues)
        }
    }

    private var quantityStep: Int { stock.market == "CN" ? 100 : 1 }

    private func tradeTimeFormatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = marketTimeZone
        formatter.dateFormat = format
        return formatter
    }

    private func loadInitialValues() {
        guard let trade = editing?.trade else {
            if accountId.isEmpty { accountId = stock.tradeAccounts.first?.id ?? "" }
            if batchId.isEmpty { batchId = stock.tBatches.first?.id ?? "" }
            if price.isEmpty, let latest = stock.quote?.latest { price = String(latest) }
            return
        }
        guard initialDate == nil else { return }
        side = trade.side
        price = String(trade.price)
        quantity = trade.quantity.formatted(.number.grouping(.never).precision(.fractionLength(0...16)))
        fees = String(trade.fees)
        note = trade.note
        let existingDate = parseQuoteDate(trade.tradedAt)
            ?? tradeTimeFormatter("yyyy-MM-dd'T'HH:mm:ss").date(from: trade.tradedAt)
            ?? tradeTimeFormatter("yyyy-MM-dd'T'HH:mm").date(from: trade.tradedAt)
        if let existingDate { tradedAt = min(existingDate, Date()) }
        initialDate = tradedAt
    }

    private func save() {
        let separator = Locale.current.decimalSeparator ?? "."
        guard let price = Double(price.replacingOccurrences(of: separator, with: ".")),
              let fees = Double(fees.replacingOccurrences(of: separator, with: ".")),
              let quantity = Double(quantity.replacingOccurrences(of: separator, with: ".")), price.isFinite, quantity.isFinite, fees.isFinite else {
            failure = "请填写成交价、股数和实际费用"
            return
        }
        let recordedAt = Date().ISO8601Format(.init(includingFractionalSeconds: true))
        let tradeTime = tradeTimeFormatter("yyyy-MM-dd'T'HH:mm:ss").string(from: tradedAt)
        failure = nil
        saving = true
        Task {
            defer { saving = false }
            do {
                if let editing {
                    let changes = MobileLedgerAction.Changes(
                        side: side, price: price, quantity: quantity, fees: fees,
                        tradedAt: initialDate == tradedAt ? editing.trade.tradedAt : tradeTime, note: note
                    )
                    try await store.record(MobileLedgerAction(.edit, quoteId: stock.id, trade: editing, changes: changes))
                } else {
                    let draft = TradeDraft(
                        id: UUID().uuidString.lowercased(), quoteId: stock.id, accountId: accountId, side: side,
                        purpose: purpose, batchId: purpose == .t && !batchId.isEmpty ? batchId : nil,
                        price: price, quantity: quantity, fees: fees, tradedAt: tradeTime,
                        recordedAt: recordedAt, note: note
                    )
                    try await store.record(draft)
                }
                dismiss()
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}
