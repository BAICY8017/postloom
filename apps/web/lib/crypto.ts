// ============================================================
// 密钥字段的加解密
//
// AES-256-GCM。加密密钥来自环境变量 CREDENTIAL_ENCRYPTION_KEY，
// 绝不入库 —— 否则数据库备份泄露即等于全部密钥泄露。
// 密文格式：base64(iv):base64(authTag):base64(ciphertext)
// ============================================================
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const ALGO = 'aes-256-gcm'
const IV_LEN = 12

function getKey(): Buffer {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY
  if (!raw) {
    throw new Error('缺少 CREDENTIAL_ENCRYPTION_KEY，无法加解密配置中的密钥字段')
  }
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) {
    throw new Error(`CREDENTIAL_ENCRYPTION_KEY 必须是 32 字节的 base64（当前 ${key.length} 字节）`)
  }
  return key
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(IV_LEN)
  const cipher = createCipheriv(ALGO, getKey(), iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64')).join(':')
}

export function decryptSecret(payload: string): string {
  const [ivB64, tagB64, dataB64] = payload.split(':')
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('密文格式非法')
  const decipher = createDecipheriv(ALGO, getKey(), Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8')
}

/** 用于回显：只露首尾各 4 位 */
export function maskSecret(plain: string | null): string {
  if (!plain) return ''
  if (plain.length <= 8) return '••••••••'
  return `${plain.slice(0, 4)}${'•'.repeat(12)}${plain.slice(-4)}`
}
