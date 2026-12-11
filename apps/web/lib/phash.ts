// ============================================================
// 感知哈希（dHash）
//
// 精确重复靠文件指纹就拦住了；拦不住的是「像素不同的同一张」——
// 压缩过、裁过边、连拍的相邻两张。dHash 对这些都稳定：
// 缩到 9×8 灰度，相邻像素比大小得 64 位。纯本地计算，不花钱。
// ============================================================
import sharp from 'sharp'

/** 64 位 dHash，十六进制字符串 */
export async function dhash(buf: Buffer): Promise<string> {
  const raw = await sharp(buf)
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer()
  let bits = 0n
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits = (bits << 1n) | (raw[y * 9 + x] > raw[y * 9 + x + 1] ? 1n : 0n)
    }
  }
  return bits.toString(16).padStart(16, '0')
}

/** 两个 dHash 的汉明距离。≤6 基本可判为同一张的变体 */
export function hamming(a: string, b: string): number {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b)
  let n = 0
  while (x) { n += Number(x & 1n); x >>= 1n }
  return n
}
