// ============================================================
// 风格示例图
//
// 「你就有这几种风格，然后有示例图，到时候让选一个即可」——
// 界面上那种 CSS 画的缩略图只能表达落点和对齐，字体、压暗、断行
// 这些真正决定好不好看的东西一概看不出来，等于凭名字猜。
//
// 所以这里用真渲染器出图：同一张实拍底图、同一句标题、同一套品牌
// 元素，十六种风格各出一张。看到的就是选到的。
//
// 一次渲染约七八秒，之后按「风格表版本号」缓存在 R2，改了 styles.ts
// 版本号自动变，示例图跟着重出，不会出现「卡片还是老样子」。
// ============================================================
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { createSupabaseAdmin } from '../supabase/server'
import { loadR2Config, putObject, presignDownload, presignMany, type R2Config } from '../r2'
import { brandConfig } from '../refdata'
import { cached } from '../cache'
import { renderPosterSeries } from './poster-series'
import { STYLE_PACKS } from './styles'
import { knockoutWhite } from './logo'

const W = 540
const H = 720

/** 示例图用的固定文案。有标点、有长度，能看出断行和字距 */
const SAMPLE = {
  role: '品牌故事',
  title: '把每一次选择，都变成安心的体验',
  subtitle: '从第一次咨询到最终交付，全程有人跟进',
}

/** 风格表的指纹。改了任何一条风格，示例图就该重出 */
function version(): string {
  return createHash('sha1').update(JSON.stringify(STYLE_PACKS)).digest('hex').slice(0, 10)
}

const keyOf = (tenantId: string, v: string, id: string) =>
  `style-samples/${tenantId}/${v}/${id}.png`

/** 挑一张适合压标题的实拍底图：观感好、有留白、能安全压字 */
async function sampleBackdrop(tenantId: string, r2: R2Config): Promise<Buffer> {
  try {
    const admin = createSupabaseAdmin()
    // 5 分图不一定有；退到 4 分，再退到不限方位。示例图的底图只要
    // 能压住字就行，不值得为它整个失败
    let key: string | undefined
    for (const q of [
      { p_min_appeal: 5, p_need_zone: '下', p_orientation: '竖版' },
      { p_min_appeal: 4, p_need_zone: '下', p_orientation: '竖版' },
      { p_min_appeal: 4, p_need_zone: null, p_orientation: null },
    ]) {
      const { data } = await admin.rpc('pick_materials', {
        p_tenant: tenantId, p_need_text: true, p_limit: 1, p_reuse_days: 0, ...q,
      })
      key = (data ?? [])[0]?.storage_key as string | undefined
      if (key) break
    }
    if (key) {
      const url = await presignDownload(r2, key, 600)
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (res.ok) {
        return await sharp(Buffer.from(await res.arrayBuffer()))
          .resize(W, H, { fit: 'cover', position: 'attention' }).png().toBuffer()
      }
    }
  } catch {
    // 图库还没建好也要能出示例图，下面兜底
  }
  // 兜底：素材库空的时候用一张渐变。示例图不该因为没素材就整个不可用
  return sharp({
    create: { width: W, height: H, channels: 3, background: { r: 58, g: 92, b: 112 } },
  }).png().toBuffer()
}

/**
 * 取十六种风格的示例图（预签名 URL）。
 * 已经出过同一版本的就直接给链接，不重复渲染。
 */
export async function styleSamples(tenantId: string): Promise<Record<string, string>> {
  const v = version()
  return cached(`style-samples:${tenantId}:${v}`, async () => {
    const r2 = await loadR2Config(tenantId)
    const keys = STYLE_PACKS.map((s) => keyOf(tenantId, v, s.id))

    // 有没有出过：探第一张就够，十六张是一批写进去的
    let exists = false
    try {
      const probe = await presignDownload(r2, keys[0], 120)
      exists = (await fetch(probe, { method: 'HEAD', signal: AbortSignal.timeout(10_000) })).ok
    } catch { exists = false }

    if (!exists) {
      const bc = await brandConfig(tenantId)
      const [photo, logo] = await Promise.all([
        sampleBackdrop(tenantId, r2),
        (async () => {
          if (!bc.logoLight) return null
          try {
            const url = await presignDownload(r2, bc.logoLight, 600)
            const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
            return res.ok ? await knockoutWhite(Buffer.from(await res.arrayBuffer())) : null
          } catch { return null }
        })(),
      ])
      // 串行渲染。十六张并行会把 resvg 的内存顶起来，而这是一次性操作，
      // 慢几秒没关系
      for (const [i, st] of STYLE_PACKS.entries()) {
        const png = await renderPosterSeries(photo, {
          pageNo: 1, total: 5, role: SAMPLE.role, title: SAMPLE.title,
          subtitle: SAMPLE.subtitle, bullets: [],
          brand: {
            logo, name: bc.badge, keywords: bc.keywords,
            website: bc.website, gold: bc.gold,
          },
        }, { width: W, height: H, gold: bc.gold, style: st })
        await putObject(r2, keys[i], png, 'image/png')
      }
    }

    const urls = await presignMany(r2, keys)
    return Object.fromEntries(
      STYLE_PACKS.map((s, i) => [s.id, urls[keys[i]]]).filter(([, u]) => u),
    ) as Record<string, string>
  }, 45 * 60_000)
}
