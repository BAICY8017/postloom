// ============================================================
// 预签名上传
// 浏览器凭签名 URL 直传对象存储，文件不经过应用服务器
// —— 小规格主机的带宽和内存不该浪费在转发文件上
// ============================================================
import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { getCurrentUser } from '@/lib/supabase/server'
import { loadR2Config, presignUpload, materialKey } from '@/lib/r2'

export const dynamic = 'force-dynamic'

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'video/mp4', 'video/quicktime']
const IMAGE_MAX_BYTES = 30 * 1024 * 1024
const VIDEO_MAX_BYTES = 500 * 1024 * 1024
const MAX_FILES = 50

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  try {
    const { files } = (await req.json()) as {
      files: { name: string; type: string; size: number }[]
    }
    if (!Array.isArray(files) || files.length === 0) {
      return NextResponse.json({ error: '缺少文件信息' }, { status: 400 })
    }
    if (files.length > MAX_FILES) {
      return NextResponse.json({ error: `单次最多 ${MAX_FILES} 个文件` }, { status: 400 })
    }

    const cfg = await loadR2Config(user.tenantId)
    const out = await Promise.all(
      files.map(async (f) => {
        if (!ALLOWED.includes(f.type)) {
          throw new Error(`${f.name}：仅支持 JPG / PNG / WebP / AVIF / MP4 / MOV`)
        }
        const maxBytes = f.type.startsWith('video/') ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES
        if (f.size > maxBytes) {
          throw new Error(`${f.name}：超过 ${f.type.startsWith('video/') ? '500MB' : '30MB'} 上限`)
        }
        const id = randomUUID()
        const ext = (f.name.match(/\.[a-z0-9]+$/i)?.[0] ?? (f.type.startsWith('video/') ? '.mp4' : '.jpg')).toLowerCase()
        const key = materialKey(user.tenantId!, id, ext)
        return { id, key, name: f.name, uploadUrl: await presignUpload(cfg, key, f.type) }
      }),
    )
    return NextResponse.json({ files: out })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '签名失败' },
      { status: 400 },
    )
  }
}
