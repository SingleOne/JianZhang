import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { getUserDataArchiveMetadata, type UserDataArchiveMetadata } from './user-data-archive'

interface EncryptedGitHubGistBackupBase {
  format: 'jianzhang-gist-encrypted-backup'
  kdf: {
    name: 'scrypt'
    salt: string
    cost: number
    blockSize: number
    parallelization: number
  }
  cipher: {
    name: 'aes-256-gcm'
    iv: string
    authTag: string
  }
  ciphertext: string
}

interface EncryptedGitHubGistBackupV1 extends EncryptedGitHubGistBackupBase {
  schemaVersion: 1
}

interface EncryptedGitHubGistBackupV2 extends EncryptedGitHubGistBackupBase {
  schemaVersion: 2
  compression: {
    name: 'gzip'
  }
}

interface EncryptedGitHubGistBackupV3 extends EncryptedGitHubGistBackupBase {
  schemaVersion: 3
  compression: {
    name: 'gzip'
  }
  archive: UserDataArchiveMetadata
}

type EncryptedGitHubGistBackup =
  EncryptedGitHubGistBackupV1 | EncryptedGitHubGistBackupV2 | EncryptedGitHubGistBackupV3

export interface PreparedGitHubGistBackup {
  archive: UserDataArchiveMetadata
  compressed: Buffer
  sizeBytes: number
}

const SCRYPT_COST = 65_536
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELIZATION = 1
const SCRYPT_MAX_MEMORY = 128 * 1024 * 1024
const SALT_BYTES = 16
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16

function deriveKey(
  password: string,
  salt: Buffer,
  options: EncryptedGitHubGistBackupBase['kdf']
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      32,
      {
        N: options.cost,
        r: options.blockSize,
        p: options.parallelization,
        maxmem: SCRYPT_MAX_MEMORY
      },
      (error, key) => {
        if (error) reject(error)
        else resolve(key)
      }
    )
  })
}

function parseEnvelope(content: string): EncryptedGitHubGistBackup {
  let value: unknown
  try {
    value = JSON.parse(content)
  } catch {
    throw new Error('GitHub Gist 中的用户数据不是有效的加密备份')
  }
  const envelope = value as {
    format?: unknown
    schemaVersion?: unknown
    compression?: { name?: unknown }
    archive?: Partial<UserDataArchiveMetadata>
    kdf?: Partial<EncryptedGitHubGistBackupBase['kdf']>
    cipher?: Partial<EncryptedGitHubGistBackupBase['cipher']>
    ciphertext?: unknown
  }
  if (
    envelope.format !== 'jianzhang-gist-encrypted-backup' ||
    (envelope.schemaVersion !== 1 &&
      envelope.schemaVersion !== 2 &&
      envelope.schemaVersion !== 3) ||
    (envelope.schemaVersion !== 1 && envelope.compression?.name !== 'gzip') ||
    (envelope.schemaVersion === 3 &&
      (typeof envelope.archive?.version !== 'string' ||
        !/^[a-f0-9]{64}$/.test(envelope.archive.version) ||
        typeof envelope.archive.generatedAt !== 'string' ||
        !Number.isFinite(Date.parse(envelope.archive.generatedAt)))) ||
    envelope.kdf?.name !== 'scrypt' ||
    envelope.cipher?.name !== 'aes-256-gcm' ||
    typeof envelope.kdf.salt !== 'string' ||
    envelope.kdf.cost !== SCRYPT_COST ||
    envelope.kdf.blockSize !== SCRYPT_BLOCK_SIZE ||
    envelope.kdf.parallelization !== SCRYPT_PARALLELIZATION ||
    typeof envelope.cipher.iv !== 'string' ||
    typeof envelope.cipher.authTag !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('GitHub Gist 中的用户数据加密格式不受支持')
  }
  return envelope as EncryptedGitHubGistBackup
}

function archiveAdditionalData(archive: UserDataArchiveMetadata): Buffer {
  return Buffer.from(JSON.stringify({ version: archive.version, generatedAt: archive.generatedAt }))
}

export function readGitHubGistBackupMetadata(content: string): UserDataArchiveMetadata | undefined {
  const envelope = parseEnvelope(content)
  return envelope.schemaVersion === 3 ? envelope.archive : undefined
}

function createBackupEnvelope(archive: UserDataArchiveMetadata): EncryptedGitHubGistBackupV3 {
  return {
    format: 'jianzhang-gist-encrypted-backup',
    schemaVersion: 3,
    compression: { name: 'gzip' },
    archive,
    kdf: {
      name: 'scrypt',
      salt: '',
      cost: SCRYPT_COST,
      blockSize: SCRYPT_BLOCK_SIZE,
      parallelization: SCRYPT_PARALLELIZATION
    },
    cipher: {
      name: 'aes-256-gcm',
      iv: '',
      authTag: ''
    },
    ciphertext: ''
  }
}

export function prepareGitHubGistBackup(
  content: string,
  archive = getUserDataArchiveMetadata(content)
): PreparedGitHubGistBackup {
  const compressed = gzipSync(content)
  const envelopeBytes = Buffer.byteLength(JSON.stringify(createBackupEnvelope(archive)), 'utf8')
  // AES-GCM preserves payload length and the four Base64 fields do not need JSON escaping.
  const sizeBytes = [SALT_BYTES, IV_BYTES, AUTH_TAG_BYTES, compressed.byteLength].reduce(
    (size, bytes) => size + 4 * Math.ceil(bytes / 3),
    envelopeBytes
  )
  return { archive, compressed, sizeBytes }
}

export async function encryptGitHubGistBackup(
  content: string | PreparedGitHubGistBackup,
  password: string
): Promise<string> {
  const backup = typeof content === 'string' ? prepareGitHubGistBackup(content) : content
  const envelope = createBackupEnvelope(backup.archive)
  const salt = randomBytes(SALT_BYTES)
  const iv = randomBytes(IV_BYTES)
  envelope.kdf.salt = salt.toString('base64')
  envelope.cipher.iv = iv.toString('base64')
  const key = await deriveKey(password, salt, envelope.kdf)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES })
  cipher.setAAD(archiveAdditionalData(backup.archive))
  const ciphertext = Buffer.concat([cipher.update(backup.compressed), cipher.final()])
  envelope.cipher.authTag = cipher.getAuthTag().toString('base64')
  envelope.ciphertext = ciphertext.toString('base64')
  return JSON.stringify(envelope)
}

export async function decryptGitHubGistBackup(content: string, password: string): Promise<string> {
  const envelope = parseEnvelope(content)
  try {
    const key = await deriveKey(password, Buffer.from(envelope.kdf.salt, 'base64'), envelope.kdf)
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.cipher.iv, 'base64'))
    if (envelope.schemaVersion === 3) decipher.setAAD(archiveAdditionalData(envelope.archive))
    decipher.setAuthTag(Buffer.from(envelope.cipher.authTag, 'base64'))
    const plainContent = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final()
    ])
    return (envelope.schemaVersion === 1 ? plainContent : gunzipSync(plainContent)).toString('utf8')
  } catch {
    throw new Error('同步密码不正确，无法解密 GitHub Gist 用户数据')
  }
}
