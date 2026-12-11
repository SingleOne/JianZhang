import Foundation

struct GitHubAccount: Codable {
    let token: String
    let login: String?
}

struct GitHubAuthorization {
    private static let clientID = "Ov23liCYRkPi2M4mnbYh"

    struct DeviceCode: Decodable {
        let deviceCode: String
        let userCode: String
        let verificationUri: URL
        let expiresIn: Int
        let interval: Int
    }

    private struct User: Decodable {
        let login: String
    }

    private struct TokenResponse: Decodable {
        let accessToken: String?
        let error: String?
    }

    static func requestCode() async throws -> DeviceCode {
        try await post("login/device/code", parameters: ["client_id": clientID, "scope": "gist"])
    }

    static func authorize(_ code: DeviceCode, api: GitHubAPI = GitHubAPI()) async throws -> GitHubAccount {
        let expiry = Date().addingTimeInterval(Double(code.expiresIn))
        var interval = max(1, code.interval)
        while Date() < expiry {
            try await Task.sleep(for: .seconds(interval))
            guard Date() < expiry else { break }
            let response: TokenResponse = try await post("login/oauth/access_token", parameters: [
                "client_id": clientID,
                "device_code": code.deviceCode,
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code"
            ])
            if let token = response.accessToken {
                let url = URL(string: "https://api.github.com/user")!
                let (data, _) = try await api.send(URLRequest(url: url, timeoutInterval: 15), token: token,
                                                   operation: "验证 GitHub 账号")
                let user = try JSONDecoder().decode(User.self, from: data)
                return GitHubAccount(token: token, login: user.login)
            }
            switch response.error {
            case "authorization_pending":
                continue
            case "slow_down":
                interval += 5
            case "access_denied":
                throw MobileError.message("GitHub 授权已取消")
            case "expired_token", "token_expired":
                throw MobileError.message("GitHub 授权码已过期，请重新连接")
            default:
                throw MobileError.message("GitHub 授权失败")
            }
        }
        throw MobileError.message("GitHub 授权码已过期，请重新连接")
    }

    private static func post<Response: Decodable>(_ path: String, parameters: [String: String]) async throws -> Response {
        var form = URLComponents()
        form.queryItems = parameters.map { URLQueryItem(name: $0.key, value: $0.value) }
        var request = URLRequest(url: URL(string: "https://github.com/\(path)")!, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data((form.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw MobileError.message("GitHub 网页授权暂不可用")
        }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Response.self, from: data)
    }
}

struct GitHubAPI {
    var session: URLSession = .shared

    func send(_ input: URLRequest, token: String, operation: String) async throws -> (Data, HTTPURLResponse) {
        guard let url = input.url, Self.isTrusted(url) else {
            throw MobileError.message("GitHub 请求地址无效")
        }
        var request = input
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("JianZhangMobile", forHTTPHeaderField: "User-Agent")
        if url.host == "api.github.com" {
            request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        }
        let (data, response) = try await session.data(for: request, delegate: GitHubRedirects())
        guard let response = response as? HTTPURLResponse else {
            throw MobileError.message("\(operation)失败，未收到 GitHub HTTP 响应")
        }
        switch response.statusCode {
        case 200...299:
            return (data, response)
        case 304 where request.value(forHTTPHeaderField: "If-None-Match") != nil:
            return (data, response)
        case 401:
            throw MobileError.message("GitHub 登录已失效，请重新登录（HTTP 401）")
        case 429:
            throw MobileError.message(rateLimitMessage(response))
        case 403:
            let message = (try? JSONDecoder().decode(APIError.self, from: data))?.message.lowercased()
            if response.value(forHTTPHeaderField: "X-RateLimit-Remaining") == "0" ||
                response.value(forHTTPHeaderField: "Retry-After") != nil || message?.contains("rate limit") == true {
                throw MobileError.message(rateLimitMessage(response))
            }
            throw MobileError.message("\(operation)被 GitHub 拒绝（HTTP 403），请检查登录账号和 Gist 授权")
        case 404:
            throw MobileError.message("\(operation)失败（HTTP 404），请检查 Gist 地址和账号访问权限")
        default:
            throw MobileError.message("\(operation)失败（HTTP \(response.statusCode)）")
        }
    }

    fileprivate static func isTrusted(_ url: URL) -> Bool {
        url.scheme == "https" && ["api.github.com", "gist.githubusercontent.com"].contains(url.host ?? "") &&
            (url.port == nil || url.port == 443) && url.user == nil && url.password == nil
    }

    private struct APIError: Decodable {
        let message: String
    }

    private func rateLimitMessage(_ response: HTTPURLResponse) -> String {
        let now = Date()
        let retryAt = response.value(forHTTPHeaderField: "Retry-After")
            .flatMap(TimeInterval.init).map { now.addingTimeInterval($0) }
        let resetAt = response.value(forHTTPHeaderField: "X-RateLimit-Reset")
            .flatMap(TimeInterval.init).map(Date.init(timeIntervalSince1970:))
        if let next = [retryAt, resetAt].compactMap({ $0 }).max(), next > now {
            return "GitHub 请求已达限额，请在 \(next.formatted(date: .abbreviated, time: .shortened)) 后重试"
        }
        return "GitHub 请求已达限额，请稍后再试"
    }
}

private final class GitHubRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        guard let url = request.url, GitHubAPI.isTrusted(url), url.host == response.url?.host else { return nil }
        return request
    }
}
