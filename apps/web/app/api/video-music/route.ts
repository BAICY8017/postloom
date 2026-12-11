import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { mediaCommand } from '@/lib/video/media'
import { downloadRecommendedMusic } from '@/lib/video/music-download'
import { loadR2Config, materialKey, putObject } from '@/lib/r2'
import { CURATED_MUSIC, musicCredit } from '@/lib/video/music'
export const maxDuration = 240
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  return NextResponse.json({ tracks: CURATED_MUSIC.map((t) => ({ ...t, preview: `https://www.incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(t.filename)}`, credit: musicCredit(t) })) })
}
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  let work: string | undefined
  try {
    const { track_id } = await req.json()
    const track = CURATED_MUSIC.find((t) => t.id === track_id)
    if (!track) return NextResponse.json({ error: '请选择推荐曲目' }, { status: 400 })
    const admin = createSupabaseAdmin(), hash = `incompetech-${track.isrc}`
    const { data: existing, error: lookupError } = await admin.from('asset_material').select('id').eq('tenant_id', user.tenantId).eq('file_hash', hash).maybeSingle()
    if (lookupError) throw new Error()
    if (existing) return NextResponse.json({ id: existing.id })
    work = await mkdtemp(join(tmpdir(), 'workbench-music-'))
    const file = join(work, 'music.mp3')
    await downloadRecommendedMusic(track.filename, file)
    const info = JSON.parse(await mediaCommand('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]))
    if (!info.streams?.some((s: { codec_type: string }) => s.codec_type === 'audio')) throw new Error()
    const id = randomUUID(), key = materialKey(user.tenantId, id, '.mp3'), buffer = await readFile(file)
    await putObject(await loadR2Config(user.tenantId), key, buffer, 'audio/mpeg')
    const { error } = await admin.from('asset_material').upsert({ id, tenant_id: user.tenantId, storage_key: key, title: track.title, kind: 'audio',
      mime_type: 'audio/mpeg', size_bytes: buffer.length, duration_ms: Math.round(Number(info.format.duration) * 1000), file_hash: hash,
      source: 'stock', usable: true, ai_status: 'skipped', uploaded_by: user.id,
      license_note: `CC BY 4.0 · Kevin MacLeod · https://incompetech.com/music/royalty-free/index.html?isrc=${track.isrc} · 核对日期 ${['carefree', 'clean-soul'].includes(track.id) ? '2026-09-22' : '2026-10-20'}`,
      gen_meta: { music_credit: musicCredit(track), license_url: 'https://creativecommons.org/licenses/by/4.0/', imported_at: new Date().toISOString() },
    }, { onConflict: 'tenant_id,file_hash', ignoreDuplicates: true })
    if (error) throw new Error()
    const { data: saved, error: savedError } = await admin.from('asset_material').select('id').eq('tenant_id', user.tenantId).eq('file_hash', hash).single()
    if (savedError || !saved) throw new Error()
    return NextResponse.json({ id: saved.id })
  } catch { return NextResponse.json({ error: '配乐下载入库失败，请稍后重试；已有素材不受影响' }, { status: 502 }) }
  finally { if (work) await rm(work, { recursive: true, force: true }).catch(() => {}) }
}
