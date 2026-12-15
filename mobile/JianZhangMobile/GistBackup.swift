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
    case calculating = "正在计算持仓收益…"
}

struct GistBackup {
    typealias Progress = @MainActor @Sendable (LedgerReadStage) -> Void

    let kernel: PortfolioKernel
    var api = GitHubAPI()
    private static let backupFile = "jianzhang-user-data.json"

    struct Download {
        let ledger: String
        let research: String
        let tag: String?
    }

    func download(_ credentials: GistCredentials, account: GitHubAccount, previousTag: String?,
                  progress: @escaping Progress) async throws -> Download? {
        await progress(.fetching)
        guard let (gist, tag) = try await readGist(credentials, account: account, previousTag: previousTag) else {
            return nil
        }
        let plain = try await readBackup(gist, credentials: credentials, account: account, progress: progress)
        await progress(.parsing)
        let backup = try await kernel.readMobileBackup(plain)
        return Download(ledger: backup.ledger, research: backup.research, tag: tag)
    }

    func uploadChanges(_ credentials: GistCredentials, account: GitHubAccount,
                       trades: [MobileLedgerChange] = [], marketIndexIds: [String]? = nil,
                       watchlistOrder: WatchlistOrder? = nil) async throws -> Download {
        guard let (gist, tag) = try await readGist(credentials, account: account),
              let version = gist.history?.first?.version else {
            throw MobileError.message("无法读取 GitHub Gist 的当前版本")
        }
        let plain = try await readBackup(gist, credentials: credentials, account: account)
        let changes = PortfolioKernel.BackupChanges(
            trades: trades, marketIndexIds: marketIndexIds, watchlistOrder: watchlistOrder)
        guard let updated = try await kernel.updateMobileBackup(plain, changes: changes) else {
            let backup = try await kernel.readMobileBackup(plain)
            return Download(ledger: backup.ledger, research: backup.research, tag: tag)
        }
        let backup = try await kernel.readMobileBackup(Data(updated.content.utf8))
        let encrypted = try await EncryptedBackup.seal(updated, password: credentials.password, kernel: kernel)
        // GitHub Gist supports conditional reads. Recheck the version after encrypting and just before PATCH.
        if let (latest, _) = try await readGist(credentials, account: account, previousTag: tag),
           latest.history?.first?.version != version {
            throw MobileError.message("GitHub Gist 已在另一台设备更新，请重新同步")
        }
        let content = String(decoding: try JSONEncoder().encode(encrypted), as: UTF8.self)
        let payload = ["files": [Self.backupFile: ["content": content]]]
        let url = URL(string: "https://api.github.com/gists")!.appending(path: credentials.gistID)
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(payload)
        _ = try await api.send(request, token: account.token, operation: "保存同步备份")
        return Download(ledger: backup.ledger, research: backup.research, tag: nil)
    }

    private func readGist(_ credentials: GistCredentials, account: GitHubAccount,
                          previousTag: String? = nil) async throws -> (Gist, String?)? {
        let url = URL(string: "https://api.github.com/gists")!.appending(path: credentials.gistID)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue(previousTag, forHTTPHeaderField: "If-None-Match")
        let (data, response) = try await api.send(request, token: account.token, operation: "读取 Gist")
        if response.statusCode == 304 { return nil }
        return (try JSONDecoder().decode(Gist.self, from: data), response.value(forHTTPHeaderField: "ETag"))
    }

    private func readBackup(_ gist: Gist, credentials: GistCredentials, account: GitHubAccount,
                            progress: Progress? = nil) async throws -> Data {
        guard let file = gist.files[Self.backupFile] else {
            throw MobileError.message("这个 Gist 没有见涨的加密备份")
        }
        return try await open(file, credentials: credentials, account: account, progress: progress)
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

    private struct Gist: Decodable {
        struct Revision: Decodable {
            let version: String
        }

        let files: [String: File]
        let history: [Revision]?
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

        func additionalData() throws -> Data {
            let encoder = JSONEncoder()
            encoder.outputFormatting = .withoutEscapingSlashes
            let versionJSON = String(decoding: try encoder.encode(version), as: UTF8.self)
            let timeJSON = String(decoding: try encoder.encode(generatedAt), as: UTF8.self)
            return Data("{\"version\":\(versionJSON),\"generatedAt\":\(timeJSON)}".utf8)
        }
    }

    static func seal(_ backup: PortfolioKernel.UpdatedBackup, password: String, kernel: PortfolioKernel) async throws -> Self {
        var salt = Data(count: 16)
        let status = salt.withUnsafeMutableBytes { bytes in
            SecRandomCopyBytes(kSecRandomDefault, bytes.count, bytes.baseAddress!)
        }
        guard status == errSecSuccess else {
            throw MobileError.message("无法生成同步加密密钥")
        }
        let key = SymmetricKey(data: try await kernel.deriveKey(password: password, salt: salt))
        let version = SHA256.hash(data: Data(backup.canonicalContent.utf8))
            .map { String(format: "%02x", $0) }.joined()
        let archive = Archive(version: version, generatedAt: backup.generatedAt)
        let compressed = try compress(Data(backup.content.utf8))
        let box = try AES.GCM.seal(compressed, using: key, authenticating: archive.additionalData())
        return Self(
            format: "jianzhang-gist-encrypted-backup",
            schemaVersion: 3,
            kdf: KDF(name: "scrypt", salt: salt, cost: 65_536, blockSize: 8, parallelization: 1),
            cipher: Cipher(name: "aes-256-gcm", iv: Data(box.nonce), authTag: box.tag),
            compression: Compression(name: "gzip"),
            archive: archive,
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
            additionalData = try archive.additionalData()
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

    private static func compress(_ data: Data) throws -> Data {
        let invalid = MobileError.message("无法压缩见涨备份")
        var stream = z_stream()
        guard deflateInit2_(&stream, Z_DEFAULT_COMPRESSION, Z_DEFLATED, MAX_WBITS + 16,
                            8, Z_DEFAULT_STRATEGY, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
            throw invalid
        }
        defer { deflateEnd(&stream) }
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
                    let status = deflate(&stream, Z_FINISH)
                    return (status, chunk.count - Int(stream.avail_out))
                }
                output.append(contentsOf: buffer.prefix(written))
                if status == Z_STREAM_END { return output }
                guard status == Z_OK else { throw invalid }
            } while true
        }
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
