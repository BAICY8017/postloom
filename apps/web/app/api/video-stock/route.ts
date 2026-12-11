import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { getSetting } from '@/lib/settings'
import { complete, parseJson } from '@/lib/ai/gateway'
import { downloadMedia } from '@/lib/video/media'
import { fetchStockJson, stockVideoUrl } from '@/lib/video/stock-api'
import { loadR2Config, materialKey, putObject } from '@/lib/r2'

export const dynamic = 'force-dynamic'
export const maxDuration = 240
interface StockVideo { id: number; url: string; image: string; duration: number; user: { name: string }; video_files: { link: string; width: number; height: number; file_type: string }[] }
const cache = new Map<string, { at: number; videos: StockVideo[] }>()
const queries = new Map<string, { at: number; query: string }>()
async function pexels(tenantId: string, url: string, stage: '搜索' | '读取视频详情') {
  const key = await getSetting(tenantId, 'pexels_api_key')
  if (!key) throw new Error('素材搜索尚未连接。请在「系统配置 → AI 模型」配置 Pexels 素材搜索；现在可以上传视频或从素材库选择。')
  return fetchStockJson(url, key, stage)
}
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const q = new URL(req.url).searchParams.get('q')?.trim().slice(0, 300)
  const page = Number(new URL(req.url).searchParams.get('page') || 1)
  if (!Number.isInteger(page) || page < 1 || page > 100) return NextResponse.json({ error: '素材页码无效' }, { status: 400 })
  if (!q) return NextResponse.json({ error: '请填写主题或搜索词' }, { status: 400 })
  try {
    if (!await getSetting(user.tenantId, 'pexels_api_key')) throw new Error('素材搜索尚未连接。请在「系统配置 → AI 模型」配置 Pexels 素材搜索；上传视频和选用素材库不受影响。')
    const cacheKey = `${user.tenantId}:${q}:${page}`
    let videos = cache.get(cacheKey)?.at && Date.now() - cache.get(cacheKey)!.at < 86400000 ? cache.get(cacheKey)!.videos : null
    if (!videos) {
      const queryKey = `${user.tenantId}:${q}`
      const cachedQuery = queries.get(queryKey)
      let query = cachedQuery && Date.now() - cachedQuery.at < 86400000 ? cachedQuery.query : ''
      if (!query) {
        const raw = await complete({ tenantId: user.tenantId, userId: user.id, purpose: 'copy_draft', scope: 'video_stock_search', maxTokens: 200,
        system: '把内容主题转为英文素材搜索词，保留明确地名和场景，不要添加未经指定的地点。返回 JSON {"query":"最多六个英文单词"}。', content: [{ type: 'text', text: q }] })
        query = String(parseJson<{ query: string }>(raw).query || q).slice(0, 120)
        if (queries.size > 200) queries.clear()
        queries.set(queryKey, { at: Date.now(), query })
      }
      const result = await pexels(user.tenantId, `https://api.pexels.com/v1/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&per_page=12&page=${page}`, '搜索')
      videos = result.videos ?? []
      if (cache.size > 200) cache.clear()
      cache.set(cacheKey, { at: Date.now(), videos: videos! })
    }
    return NextResponse.json({ page, has_more: videos!.length === 12 && page < 100, videos: videos!.map((v) => ({ id: v.id, url: v.url, title: '视频素材', thumbnail: v.image, author: v.user.name })) })
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : '搜索失败' }, { status: 400 }) }
}
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  let work: string | undefined
  try {
    const { video_id } = await req.json()
    if (!Number.isSafeInteger(video_id) || video_id <= 0) throw new Error('素材编号无效')
    const admin = createSupabaseAdmin(), hash = `pexels-video-${video_id}`
    const { data: existing, error: lookupError } = await admin.from('asset_material').select('id').eq('tenant_id', user.tenantId).eq('file_hash', hash).maybeSingle()
    if (lookupError) throw new Error('读取素材库失败，请稍后重试')
    if (existing) return NextResponse.json({ id: existing.id })
    const video: StockVideo = await pexels(user.tenantId, stockVideoUrl(video_id), '读取视频详情')
    if (video.id !== video_id || !Array.isArray(video.video_files)) throw new Error('视频详情不完整，请重新搜索后重试')
    const files = video.video_files.filter((f) => f.file_type === 'video/mp4' && f.width && f.height && f.width <= 1920 && f.height <= 1920)
      .sort((a, b) => b.width * b.height - a.width * a.height)
    const file = files[0]
    if (!file) throw new Error('该素材没有适合下载的视频版本')
    const url = new URL(file.link)
    if (url.protocol !== 'https:' || !['videos.pexels.com', 'video-files.pexels.com'].includes(url.hostname)) throw new Error('素材下载地址不受支持')
    work = await mkdtemp(join(tmpdir(), 'workbench-stock-'))
    const path = join(work, 'video.mp4')
    try { await downloadMedia(file.link, path, 100 * 1024 * 1024) }
    catch { throw new Error('视频下载失败：文件过大或下载连接异常，请重试或换一个素材') }
    const data = await readFile(path), id = randomUUID(), cfg = await loadR2Config(user.tenantId), key = materialKey(user.tenantId, id, '.mp4')
    try { await putObject(cfg, key, data, 'video/mp4') }
    catch { throw new Error('视频保存到素材存储失败，请稍后重试') }
    const { data: saved, error } = await admin.from('asset_material').upsert({ id, tenant_id: user.tenantId, kind: 'video', storage_key: key,
      title: `Pexels · ${video.user.name} · ${video.id}`, mime_type: 'video/mp4', size_bytes: data.length, width: file.width, height: file.height,
      duration_ms: Math.round(video.duration * 1000), file_hash: hash, source: 'stock', usable: true, ai_status: 'skipped', uploaded_by: user.id,
      license_note: `Pexels License | ${video.url} | 作者：${video.user.name} | https://www.pexels.com/license/ | 导入：${new Date().toISOString()}`,
    }, { onConflict: 'tenant_id,file_hash', ignoreDuplicates: true }).select('id')
    if (error) throw new Error('素材入库失败')
    if (saved?.length) return NextResponse.json({ id: saved[0].id })
    const { data: duplicate, error: duplicateError } = await admin.from('asset_material').select('id').eq('tenant_id', user.tenantId).eq('file_hash', hash).single()
    if (duplicateError || !duplicate) throw new Error('素材入库结果未确认，请重试')
    return NextResponse.json({ id: duplicate?.id })
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : '下载失败' }, { status: 400 }) }
  finally { if (work) await rm(work, { recursive: true, force: true }) }
}
