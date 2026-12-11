import Foundation
import Observation
import UIKit
import WebKit

private enum EastmoneyOrigin {
    static func containsHost(_ host: String) -> Bool {
        let domain = host.lowercased()
        return domain == "eastmoney.com" || domain.hasSuffix(".eastmoney.com")
    }

    static func contains(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", let host = url.host,
              url.user == nil, url.password == nil else { return false }
        return containsHost(host)
    }
}

private final class EastmoneyRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(EastmoneyOrigin.contains(request.url) ? request : nil)
    }
}

@MainActor
private final class EastmoneyBrowser: NSObject, WKNavigationDelegate {
    let view: WKWebView

    init(dataStore: WKWebsiteDataStore) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 720), configuration: configuration)
        super.init()
        view.navigationDelegate = self
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let frame = action.targetFrame else { decisionHandler(.cancel); return }
        decisionHandler(!frame.isMainFrame || EastmoneyOrigin.contains(action.request.url) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(!response.isForMainFrame || EastmoneyOrigin.contains(response.response.url) ? .allow : .cancel)
    }
}

@MainActor
@Observable
final class EastmoneyVerification {
    private struct Probe {
        let request: URLRequest
        let decode: @Sendable (Data) async throws -> Void
    }

    private struct Challenge {
        let id = UUID()
        let page: URL
        let probe: Probe
    }

    private(set) var recoveryRevision = 0
    private var challenge: Challenge?
    var challengeID: UUID? { challenge?.id }

    @ObservationIgnored private lazy var dataStore = WKWebsiteDataStore.default()
    @ObservationIgnored private lazy var browser = EastmoneyBrowser(dataStore: dataStore)
    @ObservationIgnored private var inspection: Task<Void, Never>?
    @ObservationIgnored private var loadedPage: URL?
    @ObservationIgnored private var cookieBootstrap: Task<Void, Never>?
    @ObservationIgnored private var lastInspection = Date.distantPast

    private static let userAgentKey = "eastmoneyVerifiedUserAgent"
    @ObservationIgnored private var userAgent = UserDefaults.standard.string(forKey: userAgentKey)
    private let session = URLSession(configuration: .ephemeral, delegate: EastmoneyRedirects(), delegateQueue: nil)

    var webView: WKWebView { browser.view }

    func fetch<T: Sendable>(_ request: URLRequest,
                            decode: @escaping @Sendable (Data) async throws -> T) async throws -> T {
        guard let url = request.url, EastmoneyOrigin.contains(url) else {
            throw MobileError.message("东方财富行情地址无效")
        }
        guard challenge == nil else { throw MobileError.message("东方财富等待手动安全验证") }
        let probe = Probe(request: request) { _ = try await decode($0) }

        do {
            if cookieBootstrap == nil {
                cookieBootstrap = Task { await importWebCookies() }
            }
            await cookieBootstrap?.value
            try Task.checkCancellation()
            let (data, response) = try await requestData(request, agent: userAgent)
            let responseURL = response.url
            let text = String(decoding: data.prefix(64_000), as: UTF8.self)
            if Self.hasChallengeText(text) {
                let redirect = EastmoneyOrigin.contains(responseURL) && responseURL != url ? responseURL : nil
                let htmlPage = response.mimeType == "text/html" ? responseURL : nil
                registerChallenge(at: redirect ?? htmlPage ?? Self.quotePage(for: url), probe: probe)
                throw MobileError.message("东方财富需要手动安全验证")
            }
            guard (200..<300).contains(response.statusCode) else {
                throw MobileError.message("东方财富暂时无法连接")
            }
            return try await decode(data)
        } catch {
            try Task.checkCancellation()
            inspectQuotePage(Self.quotePage(for: url), probe: probe)
            throw error
        }
    }

    func loadChallengePage(reload: Bool = false) async {
        guard let challenge else { return }
        await open(challenge.page, reload: reload)
    }

    func checkRecovery() async -> Bool {
        guard let challenge, !webView.isLoading, EastmoneyOrigin.contains(webView.url) else { return false }
        do {
            let pageAgent = try? await webView.evaluateJavaScript("navigator.userAgent") as? String
            await importWebCookies()
            try Task.checkCancellation()
            let (data, response) = try await requestData(challenge.probe.request, agent: pageAgent ?? userAgent)
            guard (200..<300).contains(response.statusCode) else { return false }
            try await challenge.probe.decode(data)
            try Task.checkCancellation()
            guard self.challenge?.id == challenge.id else { return false }
            if let pageAgent {
                userAgent = pageAgent
                UserDefaults.standard.set(pageAgent, forKey: Self.userAgentKey)
            }
            self.challenge = nil
            loadedPage = nil
            recoveryRevision += 1
            return true
        } catch {
            return false
        }
    }

    private func requestData(_ original: URLRequest, agent: String?) async throws -> (Data, HTTPURLResponse) {
        var request = original
        if let agent { request.setValue(agent, forHTTPHeaderField: "User-Agent") }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, EastmoneyOrigin.contains(http.url) else {
            throw MobileError.message("东方财富响应无效")
        }
        return (data, http)
    }

    private func importWebCookies() async {
        for cookie in await dataStore.httpCookieStore.allCookies()
        where EastmoneyOrigin.containsHost(String(cookie.domain.drop(while: { $0 == "." }))) {
            session.configuration.httpCookieStorage?.setCookie(cookie)
        }
    }

    private func registerChallenge(at page: URL, probe: Probe) {
        guard challenge == nil else { return }
        inspection?.cancel()
        challenge = Challenge(page: page, probe: probe)
    }

    private func open(_ page: URL, reload: Bool = false) async {
        guard EastmoneyOrigin.contains(page), reload || loadedPage != page else { return }
        let cookies = session.configuration.httpCookieStorage?.cookies ?? []
        for cookie in cookies {
            await dataStore.httpCookieStore.setCookie(cookie)
        }
        guard !Task.isCancelled else { return }
        loadedPage = page
        webView.load(URLRequest(url: page, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
    }

    private func inspectQuotePage(_ page: URL, probe: Probe) {
        guard UIApplication.shared.applicationState == .active, challenge == nil, inspection == nil,
              Date().timeIntervalSince(lastInspection) >= 60 else { return }
        lastInspection = Date()
        inspection = Task {
            defer { inspection = nil }
            await open(page, reload: true)
            for _ in 0..<15 {
                do {
                    try await Task.sleep(for: .seconds(1))
                } catch {
                    return
                }
                guard !webView.isLoading, EastmoneyOrigin.contains(webView.url) else { continue }
                let visible = try? await webView.evaluateJavaScript(Self.visibleChallengeScript) as? Bool
                if visible == true {
                    registerChallenge(at: page, probe: probe)
                    return
                }
            }
        }
    }

    private static func quotePage(for url: URL) -> URL {
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        let ids = query?.first { $0.name == "secid" || $0.name == "secids" }?.value
        if let id = ids?.split(separator: ",").first,
           id.wholeMatch(of: /[A-Za-z0-9.-]+/) != nil {
            return URL(string: "https://quote.eastmoney.com/unify/r/\(id)")!
        }
        return URL(string: "https://quote.eastmoney.com/center/gridlist.html#hs_a_board")!
    }

    static func hasChallengeText(_ text: String) -> Bool {
        let titleTag = #"(?is)<title\b[^>]*>.*?</title>"#
        let prompt = text.range(of: titleTag, options: .regularExpression).map { String(text[$0]) } ??
            text.replacingOccurrences(of: #"(?is)<(script|style)\b[^>]*>.*?</\1>"#,
                                      with: "", options: .regularExpression)
        return prompt.range(of: challengePattern, options: .regularExpression) != nil
    }

    private static let challengePattern = #"(?:安全|访问|人机|滑动|滑块)验证|(?:拖动|滑动|按住)[^\n<>]{0,40}滑块|请[^\n<>]{0,20}完成验证"#
    private static let visibleChallengeScript = #"""
    (() => {
        const visible = element => {
            const style = getComputedStyle(element);
            return element.getClientRects().length > 0 &&
                style.visibility !== 'hidden' && style.display !== 'none';
        };
        if (/\#(challengePattern)/.test(document.body?.innerText ?? '')) return true;
        const controls = document.querySelectorAll(
            'iframe[src*="captcha"], iframe[src*="verify"], #nc_1_wrapper, .nc-container, .geetest_panel, .geetest_panel_box, .geetest_holder, [id*="captcha"], [class*="captcha"]'
        );
        return [...controls].some(visible);
    })()
    """#
}
