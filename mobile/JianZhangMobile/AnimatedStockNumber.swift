import SwiftUI

struct StockNumber: Equatable {
    let value: Double?
    let text: String
    var currency: String?

    static func price(_ value: Double?, currency: String?) -> Self {
        Self(value: value, text: quotePrice(value, currency: currency), currency: currency)
    }

    static func money(_ value: Double?, currency: String) -> Self {
        Self(value: value, text: amount(value, currency: currency), currency: currency)
    }

    static func rate(_ value: Double?) -> Self {
        Self(value: value, text: percent(value, showsPositiveSign: false))
    }

    func slideFrom(_ previous: Self) -> Edge? {
        guard let old = previous.value, let value, old != value,
              currency == previous.currency, text != previous.text else { return nil }
        return value > old ? .bottom : .top
    }
}

struct AnimatedStockNumber: View {
    let number: StockNumber
    var alignment: HorizontalAlignment = .leading

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var slide: Slide?

    private struct Slide: Identifiable {
        let id = UUID()
        let previous: String
        let from: Edge
    }

    var body: some View {
        let canAnimate = !reduceMotion && scenePhase == .active
        // Only the current text participates in layout, including baseline and scale fitting.
        Text(verbatim: number.text)
            .opacity(slide == nil || !canAnimate ? 1 : 0)
            .overlay {
                if let slide, canAnimate {
                    SlidingText(old: slide.previous, new: number.text, from: slide.from, alignment: alignment) {
                        if self.slide?.id == slide.id { self.slide = nil }
                    }
                    .id(slide.id)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: number.text))
            .onChange(of: number) { previous, current in
                guard canAnimate, let edge = current.slideFrom(previous) else {
                    slide = nil
                    return
                }
                slide = Slide(previous: previous.text, from: edge)
            }
            .onChange(of: canAnimate) { slide = nil }
            .onDisappear { slide = nil }
    }

    // Match the desktop AnimatedNumber curve and move the whole formatted value as one line.
    private struct SlidingText: View {
        let old: String
        let new: String
        let from: Edge
        let alignment: HorizontalAlignment
        let finished: () -> Void
        @State private var arrived = false

        var body: some View {
            let anchor = Alignment(horizontal: alignment, vertical: .center)
            GeometryReader { proxy in
                let size = proxy.size
                let shift = from == .bottom ? size.height : -size.height
                Text(verbatim: old)
                    .minimumScaleFactor(0.75)
                    .frame(width: size.width, height: size.height, alignment: anchor)
                    .offset(y: arrived ? -shift : 0)
                Text(verbatim: new)
                    .frame(width: size.width, height: size.height, alignment: anchor)
                    .offset(y: arrived ? 0 : shift)
            }
            .clipped()
            .onAppear {
                withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: 1)) {
                    arrived = true
                } completion: {
                    finished()
                }
            }
        }
    }
}

#if DEBUG
#Preview("股票行数字变化") {
    @Previewable @State var index = 0
    let changes: [Double?] = [-0.02, 0.01, 0.03, 0, -0.01, nil]
    let change = changes[index]
    let profit = change.map { $0 * 1_000 }
    VStack(spacing: 16) {
        HStack {
            AnimatedStockNumber(number: .price(change.map { 10 + $0 }, currency: "CNY"))
            Spacer()
            AnimatedStockNumber(number: .rate(change.map { $0 * 10 }), alignment: .center)
                .foregroundStyle(direction(change))
            Spacer()
            AnimatedStockNumber(number: .money(profit, currency: "CNY"), alignment: .trailing)
                .foregroundStyle(direction(profit))
        }
        .monospacedDigit()
        Button("下一笔行情") { index = (index + 1) % changes.count }
    }
    .padding()
}
#endif
