import SwiftUI

struct GitHubAuthorizationView: View {
    @Environment(\.dismiss) private var dismiss
    let store: PortfolioStore
    @State private var code: GitHubAuthorization.DeviceCode?
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            Form {
                if let failure {
                    Text(failure).foregroundStyle(.secondary)
                } else if let code {
                    LabeledContent("授权码") {
                        Text(code.userCode).monospaced().textSelection(.enabled)
                    }
                    Link("在 GitHub 输入授权码", destination: code.verificationUri)
                    ProgressView("等待 GitHub 确认")
                } else {
                    ProgressView("正在获取授权码")
                }
            }
            .navigationTitle("登录 GitHub")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .task {
                do {
                    let deviceCode = try await GitHubAuthorization.requestCode()
                    code = deviceCode
                    let account = try await GitHubAuthorization.authorize(deviceCode)
                    try await store.setGitHubAccount(account)
                    dismiss()
                    Task { await store.synchronizeLedger(ignoreTag: true) }
                } catch {
                    if !Task.isCancelled { failure = error.localizedDescription }
                }
            }
        }
    }
}
