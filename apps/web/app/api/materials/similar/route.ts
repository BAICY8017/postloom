import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignDownload, presignMany } from '@/lib/r2'
import { dhash, hamming } from '@/lib/phash'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * 找相似图。
 *
 * 先把还没有感知哈希的补齐（下载原图本地算，不花 token），
 * 再两两比对：汉明距离 ≤6 归为一组。全库几百张是 O(n²)
 * 位运算，毫秒级，不值得上索引。
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const admin = createSupabaseAdmin()
  const tid = user.tenantId

  // ① 补齐缺的 phash
  const { data: missing } = await admin.from('asset_material')
    .select('id, storage_key').eq('tenant_id', tid).is('phash', null).limit(300)
  let backfilled = 0
  if (missing?.length) {
    const cfg = await loadR2Config(tid)
    let cursor = 0
    await Promise.all(Array.from({ length: Math.min(6, missing.length) }, async () => {
      for (;;) {
        const i = cursor++
        if (i >= missing.length) return
        const m = missing[i]
        try {
          const url = await presignDownload(cfg, m.storage_key as string, 300)
          const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
          if (!res.ok) continue
          const h = await dhash(Buffer.from(await res.arrayBuffer()))
          await admin.from('asset_material').update({ phash: h })
            .eq('id', m.id).eq('tenant_id', tid)
          backfilled++
        } catch { /* 单张失败跳过，下次再补 */ }
      }
    }))
  }

  // ② 两两比对分组（并查集）
  const { data: all } = await admin.from('asset_material')
    .select('id, title, storage_key, phash, width, height, size_bytes, used_count, ai_quality, created_at')
    .eq('tenant_id', tid).not('phash', 'is', null)
  const rows = all ?? []
  const parent = rows.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (hamming(rows[i].phash as string, rows[j].phash as string) <= 6) {
        parent[find(j)] = find(i)
      }
    }
  }
  const groupMap = new Map<number, number[]>()
  rows.forEach((_, i) => {
    const r = find(i)
    groupMap.set(r, [...(groupMap.get(r) ?? []), i])
  })
  const clusters = [...groupMap.values()].filter((g) => g.length > 1)

  // 缩略图一次签完
  const keys = clusters.flat().map((i) => rows[i].storage_key as string)
  let urls: Record<string, string> = {}
  if (keys.length) {
    try { urls = await presignMany(await loadR2Config(tid), [...new Set(keys)]) } catch { /* 无预览也能操作 */ }
  }

  const groups = clusters.map((g) => {
    const items = g.map((i) => rows[i]).map((m) => ({
      id: m.id, title: m.title,
      url: urls[m.storage_key as string] ?? null,
      width: m.width, height: m.height, size_bytes: m.size_bytes,
      used_count: m.used_count, ai_quality: m.ai_quality,
    }))
    // 建议保留哪张：被引用过的 > 分辨率高的 > 质量分高的。
    // 只是建议 —— 删哪张始终由人勾选
    const keep = [...items].sort((a, b) =>
      (b.used_count ?? 0) - (a.used_count ?? 0)
      || ((b.width ?? 0) * (b.height ?? 0)) - ((a.width ?? 0) * (a.height ?? 0))
      || (b.ai_quality ?? 0) - (a.ai_quality ?? 0))[0]
    return { keep: keep.id, items }
  }).sort((a, b) => b.items.length - a.items.length)

  return NextResponse.json({ groups, backfilled, scanned: rows.length })
}
