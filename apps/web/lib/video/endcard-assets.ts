import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { endcardPreset } from './endcard-catalog'
import { inspectObject, loadR2Config, putObject } from '../r2'

export async function readEndcardPreset(tenantId: string, id: string, thumbnail = false) {
  const preset = endcardPreset(tenantId, id)
  if (!preset) throw new Error('请选择可用的封底样式')
  // 只从服务端白名单取文件名，不接受客户端路径；Docker 显式复制 assets 目录。
  const data = await readFile(join(process.cwd(), 'assets/endcards', `${preset.id}${thumbnail ? '-thumb' : ''}.jpg`))
  return { preset, data }
}
export async function freezeEndcardPreset(tenantId: string, id: string) {
  const { preset, data } = await readEndcardPreset(tenantId, id)
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 20)
  const key = `tenant/${tenantId}/brand/endcards/${preset.id}-${hash}.jpg`
  const cfg = await loadR2Config(tenantId)
  try { await inspectObject(cfg, key) }
  catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw new Error('读取封底失败，请稍后重试')
    await putObject(cfg, key, data, 'image/jpeg')
  }
  // 内容哈希随快照保存：以后模板升级不会悄悄替换旧成片使用的封底。
  return { key, title: preset.title }
}
