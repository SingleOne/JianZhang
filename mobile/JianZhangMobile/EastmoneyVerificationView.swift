import SwiftUI
import WebKit

struct EastmoneyVerificationView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    let verification: EastmoneyVerification
    @State private var reload = 0
    @State private var didNotify = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Text("请在东方财富官方页面手动完成滑动验证。行情恢复后会自动返回。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                EastmoneyVerificationPage(webView: verification.webView)
            }
            .navigationTitle("东方财富安全验证")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("重新加载", systemImage: "arrow.clockwise") { reload += 1 }
                }
            }
            .onAppear {
                guard !didNotify else { return }
                didNotify = true
                Task { await MarketNotifications.shared.postEastmoneyVerification() }
            }
            .task(id: reload) {
                await verification.loadChallengePage(reload: reload > 0)
            }
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(5))
                    } catch {
                        return
                    }
                    if await verification.checkRecovery() {
                        dismiss()
                        return
                    }
                }
            }
        }
    }
}

private struct EastmoneyVerificationPage: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> WKWebView { webView }

    func updateUIView(_ view: WKWebView, context: Context) {}
}
