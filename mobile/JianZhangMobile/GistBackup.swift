import CryptoKit
import Foundation
import Security
import zlib

struct GistCredentials: Codable, Equatable {
    let gistID: String
    let password: String

    static func identifier(for link: String) -> String {
        let value = link.trimmingCharacters(in: .whitespacesAndNewlines)
        if let url = URL(string: value), url.scheme == "https", url.host == "gist.github.com" {
            return url.lastPathComponent.lowercased()
        }
        return value.lowercased()
    }

    init(link: String, password: String) throws {
        let id = Self.identifier(for: link)
        guard id.wholeMatch(of: /[a-f0-9]{8,64}/) != nil else {
            throw MobileError.message("请填写 GitHub Gist 链接或 ID")
        }
        let password = password.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !password.isEmpty else { throw MobileError.message("请输入桌面同步密码") }
        self.gistID = id
        self.password = password
    }
}

struct GistConnection: Codable {
    var credentials: GistCredentials?
    var account: GitHubAccount?

    func hasSavedPassword(for link: String) -> Bool {
        credentials?.gistID == GistCredentials.identifier(for: link)
    }

    func credentials(for link: String, password: String) throws -> GistCredentials {
        if password.isEmpty, let credentials, hasSavedPassword(for: link) { return credentials }
        return try GistCredentials(link: link, password: password)
    }

    private struct Legacy: Decodable {
        let gistID: String
        let password: String
        let accessToken: String?
    }

    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "singleone.jianzhang.mobile",
        kSecAttrAccount as String: "gist-read"
    ]

    static func load() throws -> Self {
        var query = query
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return Self() }
        guard status == errSecSuccess, let data = item as? Data else {
            throw MobileError.message("无法读取钥匙串里的同步设置")
        }
        return try decode(data)
    }

    static func decode(_ data: Data) throws -> Self {
        let decoder = JSONDecoder()
        if let legacy = try? decoder.decode(Legacy.self, from: data) {
            return Self(
                credentials: try GistCredentials(link: legacy.gistID, password: legacy.password),
                account: legacy.accessToken.map { GitHubAccount(token: $0, login: nil) }
            )
        }
        return try decoder.decode(Self.self, from: data)
    }

    func save() throws {
        let data = try JSONEncoder().encode(self)
        let values = [kSecValueData as String: data]
        var status = SecItemUpdate(Self.query as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            var item = Self.query.merging(values) { _, value in value }
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else {
            throw MobileError.message("无法保存同步设置到钥匙串")
        }
    }
}

enum LedgerReadStage: String {
    case preparing = "准备读取…"
    case fetching = "正在读取 Gist…"
    case downloading = "正在下载备份…"
    case decrypting = "正在解密账本…"
    case parsing = "正在解析账本…"
    case indices = "正在读取指数设置…"
    case watchlist = "正在读取自选顺序…"
    case calculating = "正在计算持仓收益…"
}

struct GistBackup {
    typealias Progress = @MainActor @Sendable (LedgerReadStage) -> Void

    let kernel: PortfolioKernel
    var api = GitHubAPI()

    struct Download {
        let ledger: String
        let research: String
        let marketIndexSelection: MarketIndexSelection?
        let watchlistOrder: WatchlistOrder?
        let tag: String?
    }

    func download(_ credentials: GistCredentials, account: GitHubAccount, previousTag: String?,
                  progress: @escaping Progress) async throws -> Download? {
        await progress(.fetching)
        let url = URL(string: "https://api.github.com/gists")!.appending(path: credentials.gistID)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue(previousTag, forHTTPHeaderField: "If-None-Match")
        let (data, response) = try await api.send(request, token: account.token, operation: "读取 Gist")
        if response.statusCode == 304 { return nil }
        let gist = try JSONDecoder().decode(Gist.self, from: data)
        guard let file = gist.files["jianzhang-user-data.json"] else {
            throw MobileError.message("这个 Gist 没有见涨的加密备份")
        }

        let plain = try await open(file, credentials: credentials, account: account, progress: progress)
        await progress(.parsing)
        let backup = try await kernel.readMobileBackup(plain)
        var selection: MarketIndexSelection?
        var tag = response.value(forHTTPHeaderField: "ETag")
        if let settingsFile = gist.files[MarketIndexSelection.filename] {
            await progress(.indices)
            do {
                let content = try await open(settingsFile, credentials: credentials, account: account)
                selection = try await kernel.readMarketIndexSelection(content, gistID: credentials.gistID)
            } catch {
                try Task.checkCancellation()
                // The ledger can still be restored if the independent settings file is unreadable.
                tag = nil
            }
        }
        var order: WatchlistOrder?
        if let orderFile = gist.files[WatchlistOrder.filename] {
            await progress(.watchlist)
            do {
                let content = try await open(orderFile, credentials: credentials, account: account)
                order = try await kernel.readWatchlistOrder(content, gistID: credentials.gistID)
            } catch {
                try Task.checkCancellation()
                tag = nil
            }
        }
        return Download(
            ledger: backup.ledger,
            research: backup.research,
            marketIndexSelection: selection,
            watchlistOrder: order,
            tag: tag
        )
    }

    func uploadTrades(_ trades: [MobileLedgerChange], deviceID: String,
                      credentials: GistCredentials, account: GitHubAccount) async throws {
        let journal = MobileTradeJournal(gistId: credentials.gistID, trades: trades)
        try await upload(journal, file: "jianzhang-mobile-trades-\(deviceID).json",
                         credentials: credentials, account: account, operation: "上传手机账本变更")
    }

    func uploadMarketIndexSelection(_ selection: MarketIndexSelection,
                                    credentials: GistCredentials, account: GitHubAccount) async throws {
        try await upload(selection, file: MarketIndexSelection.filename,
                         credentials: credentials, account: account, operation: "保存市场指数设置")
    }

    func uploadWatchlistOrder(_ order: WatchlistOrder,
                              credentials: GistCredentials, account: GitHubAccount) async throws {
        try await upload(order, file: WatchlistOrder.filename,
                         credentials: credentials, account: account, operation: "保存自选顺序")
    }

    private func open(_ file: File, credentials: GistCredentials, account: GitHubAccount,
                      progress: Progress? = nil) async throws -> Data {
        let encrypted: Data
        if file.truncated != true, let content = file.content {
            encrypted = Data(content.utf8)
        } else {
            guard let url = file.rawURL, url.scheme == "https", url.host == "gist.githubusercontent.com" else {
                throw MobileError.message("Gist 的备份下载地址无效")
            }
            await progress?(.downloading)
            let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
            (encrypted, _) = try await api.send(request, token: account.token, operation: "下载 Gist 备份文件")
        }
        await progress?(.decrypting)
        let envelope = try JSONDecoder().decode(EncryptedBackup.self, from: encrypted)
        return try await envelope.open(password: credentials.password, kernel: kernel)
    }

    private func upload(_ value: some Encodable, file: String, credentials: GistCredentials,
                        account: GitHubAccount, operation: String) async throws {
        let plain = try JSONEncoder().encode(value)
        let encrypted = try await EncryptedBackup.seal(plain, password: credentials.password, kernel: kernel)
        let payload = ["files": [file: ["content": String(decoding: try JSONEncoder().encode(encrypted), as: UTF8.self)]]]
        let url = URL(string: "https://api.github.com/gists")!.appending(path: credentials.gistID)
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        _ = try await api.send(request, token: account.token, operation: operation)
    }

    private struct Gist: Decodable {
        let files: [String: File]
    }

    private struct File: Decodable {
        let content: String?
        let truncated: Bool?
        let rawURL: URL?

        enum CodingKeys: String, CodingKey {
            case content, truncated
            case rawURL = "raw_url"
        }
    }
}

struct EncryptedBackup: Codable {
    let format: String
    let schemaVersion: Int
    let kdf: KDF
    let cipher: Cipher
    let compression: Compression?
    let archive: Archive?
    let ciphertext: Data

    struct KDF: Codable {
        let name: String
        let salt: Data
        let cost: Int
        let blockSize: Int
        let parallelization: Int
    }

    struct Cipher: Codable {
        let name: String
        let iv: Data
        let authTag: Data
    }

    struct Compression: Codable {
        let name: String
    }

    struct Archive: Codable {
        let version: String
        let generatedAt: String
    }

    static func seal(_ data: Data, password: String, kernel: PortfolioKernel) async throws -> Self {
        var salt = Data(count: 16)
        let status = salt.withUnsafeMutableBytes { bytes in
            SecRandomCopyBytes(kSecRandomDefault, bytes.count, bytes.baseAddress!)
        }
        guard status == errSecSuccess else {
            throw MobileError.message("无法生成同步加密密钥")
        }
        let key = SymmetricKey(data: try await kernel.deriveKey(password: password, salt: salt))
        let box = try AES.GCM.seal(data, using: key)
        return Self(
            format: "jianzhang-gist-encrypted-backup",
            schemaVersion: 1,
            kdf: KDF(name: "scrypt", salt: salt, cost: 65_536, blockSize: 8, parallelization: 1),
            cipher: Cipher(name: "aes-256-gcm", iv: Data(box.nonce), authTag: box.tag),
            compression: nil,
            archive: nil,
            ciphertext: box.ciphertext
        )
    }

    func open(password: String, kernel: PortfolioKernel) async throws -> Data {
        guard format == "jianzhang-gist-encrypted-backup",
              (1...3).contains(schemaVersion),
              schemaVersion == 1 || compression?.name == "gzip",
              kdf.name == "scrypt", kdf.cost == 65_536, kdf.blockSize == 8, kdf.parallelization == 1,
              kdf.salt.count == 16, cipher.name == "aes-256-gcm",
              cipher.iv.count == 12, cipher.authTag.count == 16 else {
            throw MobileError.message("暂不支持这个见涨备份格式")
        }

        var additionalData = Data()
        if schemaVersion == 3 {
            guard let archive else { throw MobileError.message("备份缺少版本信息") }
            let encoder = JSONEncoder()
            encoder.outputFormatting = .withoutEscapingSlashes
            let version = String(decoding: try encoder.encode(archive.version), as: UTF8.self)
            let generatedAt = String(decoding: try encoder.encode(archive.generatedAt), as: UTF8.self)
            additionalData = Data("{\"version\":\(version),\"generatedAt\":\(generatedAt)}".utf8)
        }

        let key = SymmetricKey(data: try await kernel.deriveKey(password: password, salt: kdf.salt))
        let box = try AES.GCM.SealedBox(
            nonce: AES.GCM.Nonce(data: cipher.iv), ciphertext: ciphertext, tag: cipher.authTag
        )
        let plain: Data
        do {
            plain = try AES.GCM.open(box, using: key, authenticating: additionalData)
        } catch {
            throw MobileError.message("同步密码不正确或备份已损坏")
        }
        return schemaVersion == 1 ? plain : try decompress(plain)
    }

    private func decompress(_ data: Data) throws -> Data {
        let invalid = MobileError.message("无法解压见涨备份")
        var stream = z_stream()
        guard inflateInit2_(&stream, MAX_WBITS + 16, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
            throw invalid
        }
        defer { inflateEnd(&stream) }
        return try data.withUnsafeBytes { input in
            guard let address = input.bindMemory(to: UInt8.self).baseAddress else { throw invalid }
            stream.next_in = UnsafeMutablePointer(mutating: address)
            stream.avail_in = UInt32(input.count)

            var output = Data()
            var buffer = [UInt8](repeating: 0, count: 64 * 1024)
            repeat {
                let (status, written) = buffer.withUnsafeMutableBufferPointer { chunk in
                    stream.next_out = chunk.baseAddress
                    stream.avail_out = UInt32(chunk.count)
                    let status = inflate(&stream, Z_NO_FLUSH)
                    return (status, chunk.count - Int(stream.avail_out))
                }
                output.append(contentsOf: buffer.prefix(written))
                if status == Z_STREAM_END { return output }
                guard status == Z_OK else { throw invalid }
            } while true
        }
    }
}
