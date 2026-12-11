import { get } from 'node:https'
import { createWriteStream } from 'node:fs'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

// 作者站点的 IPv6 在部署网络会超时；仅此固定官网的下载使用 IPv4，不改其他素材请求。
export async function downloadRecommendedMusic(filename: string, path: string, maxBytes = 50 * 1024 * 1024) {
  const url = `https://www.incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(filename)}`
  await new Promise<void>((resolve, reject) => {
    const request = get(url, { family: 4, signal: AbortSignal.timeout(180_000) }, response => {
      if (response.statusCode !== 200) {
        response.resume()
        reject(new Error('读取推荐音乐失败，请稍后重试'))
        return
      }
      let bytes = 0
      void pipeline(response, new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length
          callback(bytes > maxBytes ? new Error('音乐文件过大') : null, chunk)
        },
      }), createWriteStream(path)).then(() => resolve(), reject)
    })
    request.on('error', reject)
  })
}
