// ============================================================
// 海报排版器（底图压字模式）
//
// 版式照着「促销海报」的经典范式做，运营给了一张
// 参考图，说要「看一眼就吸引人」的那种。拆下来是这套结构：
//
//   眉标（小） → 巨标题 → 副标 →（照片是主角，铺满）
//   → 巨价格（视觉锤）→ 适用日期条 → 四栏卖点 → 免责小字
//
// 上一版我把信息塞进一个半透明信息板，占了画面下半部分 ——
// 照片被挤成配角，一眼看过去平淡（运营原话：很丑很丑）。
// 这一版反过来：【照片铺满，文字压在图上】，只用渐变压暗保证可读，
// 不再有大面积的板子。
//
// 另一个关键取舍：海报正面只放钩子。编号、赠送清单、费用说明
// 这些明细不上正面，归发布正文 —— 塞进去就又变成信息板了。
// ============================================================
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { getFonts, type FontScheme } from './fonts'
import { box, txt, fitSize, type El } from './primitives'
import type { PosterData } from '../ai/gen-plan'

export interface PosterOptions {
  width: number
  height: number
  /** 品牌区占的高度比例，底部内容要给它让位 */
  plateRatio: number
  gold?: string
  lang?: string
  fontScheme?: FontScheme
}

const S = (v: unknown, d = '') => (v == null ? d : String(v))
/** 压在照片上的字，全部带这个阴影 —— 任何照片上都读得清 */
const SH = '0 0.12em 0.5em rgba(0,0,0,0.85), 0 0 0.25em rgba(0,0,0,0.6)'

export async function renderPoster(
  photo: Buffer, data: PosterData, o: PosterOptions,
): Promise<Buffer> {
  const { width: W, height: H } = o
  const u = W / 100
  const hU = (H * 100) / W
  const gold = o.gold || '#c8a253'

  const title = S(data.title)
  const titleSub = S(data.titleSub)
  const eyebrow = S(data.eyebrow)
  const subtitle = S(data.subtitle)
  // 模型偶尔不守字数约束，版面这一侧也要兜住 —— 圆牌塞不下整句话
  const promo = S(data.promo).replace(/[。.！!]+$/, '').slice(0, 8)
  const price = data.price
  const hasPrice = Boolean(price?.number?.trim())
  const validity = S(data.validity)
  const highlights = (data.highlights ?? []).map((x) => S(x)).filter(Boolean).slice(0, 4)
  const footnote = S(data.footnote)

  const plateH = hU * o.plateRatio
  // 标题：占画面宽度一大半，字号按长度自适应
  const titleSize = Math.min(fitSize([title], 88, 13), 13)
  // 英文标题按可用宽度收 —— 上一版「IN 地名」这类较长的英文副标顶穿了画面
  const subSize = titleSub ? Math.min(fitSize([titleSub], 80, 6.6), 6.6) : 0
  // 价格数字是第二落点，给足字号
  const priceSize = hasPrice ? Math.min(fitSize([S(price?.number)], 46, 17), 17) : 0

  return sharp(
    new Resvg(
      await satori(
        box(
          { width: '100%', height: '100%', position: 'relative', flexDirection: 'column' },
          [
            {
              type: 'img',
              props: {
                src: `data:image/png;base64,${photo.toString('base64')}`,
                style: { position: 'absolute', top: 0, left: 0, width: W, height: H,
                         objectFit: 'cover' },
              },
            } as El,
            // 顶部压暗：标题区
            box({ position: 'absolute', top: 0, left: 0, right: 0, height: 40 * u,
                  background: 'linear-gradient(180deg, rgba(6,10,14,0.72) 0%, rgba(6,10,14,0.28) 62%, rgba(6,10,14,0) 100%)' }, []),
            // 底部压暗：价格和卖点区，要更深
            box({ position: 'absolute', left: 0, right: 0, bottom: 0, height: 52 * u,
                  background: 'linear-gradient(0deg, rgba(6,10,14,0.92) 0%, rgba(6,10,14,0.74) 42%, rgba(6,10,14,0.2) 78%, rgba(6,10,14,0) 100%)' }, []),

            // ---------- 顶部：眉标 + 巨标题 + 副标 ----------
            box({
              position: 'absolute', top: 3.4 * u, left: 5 * u, right: 5 * u,
              flexDirection: 'column', alignItems: 'center',
            }, [
              ...(eyebrow ? [txt({
                fontSize: 2.9 * u, color: 'rgba(255,255,255,0.9)',
                letterSpacing: 0.24 * u, textShadow: SH, marginBottom: 1.4 * u,
              }, eyebrow)] : []),
              txt({
                fontSize: titleSize * u, fontWeight: 800, color: '#fff',
                lineHeight: 1.12, letterSpacing: 0.02 * u, textShadow: SH,
              }, title),
              ...(titleSub ? [txt({
                fontSize: subSize * u, fontWeight: 800, color: '#fff',
                lineHeight: 1.2, marginTop: 0.6 * u, textShadow: SH,
              }, titleSub)] : []),
              ...(subtitle ? [txt({
                // 有促销角标时可用宽度要让出右上角那一块，
                // 否则副标会被圆牌压住（实测踩到）
                fontSize: Math.min(3.3, fitSize([subtitle], promo ? 62 : 84, 3.3)) * u,
                color: 'rgba(255,255,255,0.94)', maxWidth: (promo ? 66 : 88) * u,
                marginTop: 1.6 * u, letterSpacing: 0.06 * u, textShadow: SH,
                whiteSpace: 'nowrap',
              }, subtitle)] : []),
            ]),

            // ---------- 促销角标 ----------
            ...(promo ? [box({
              position: 'absolute', top: 27 * u, right: 5 * u,
              width: 17 * u, height: 17 * u, borderRadius: 99,
              background: '#d0342c', alignItems: 'center', justifyContent: 'center',
              flexDirection: 'column',
            }, [
              txt({ fontSize: 3.4 * u, fontWeight: 800, color: '#fff',
                    lineHeight: 1.3, textAlign: 'center' }, promo),
            ])] : []),

            // ---------- 底部：价格 + 日期 + 卖点 + 免责 ----------
            box({
              position: 'absolute', left: 5 * u, right: 5 * u,
              bottom: (plateH + 2.4) * u, flexDirection: 'column', alignItems: 'center',
            }, [
              ...(hasPrice ? [box({ alignItems: 'flex-end', gap: 1.4 * u,
                                    marginBottom: validity ? 2 * u : 2.6 * u }, [
                ...(price?.prefix?.trim() ? [box({
                  background: 'rgba(255,255,255,0.16)',
                  borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(255,255,255,0.4)',
                  padding: `${0.9 * u}px ${1.4 * u}px`, marginBottom: 2.4 * u,
                  maxWidth: 13 * u,
                }, [
                  txt({ fontSize: 2.7 * u, color: '#fff', lineHeight: 1.35,
                        textAlign: 'center' }, S(price?.prefix)),
                ])] : []),
                txt({
                  fontSize: priceSize * u, fontWeight: 800, color: '#fff',
                  lineHeight: 0.95, letterSpacing: -0.02 * u, textShadow: SH,
                }, S(price?.number)),
                ...(price?.unit?.trim() ? [txt({
                  fontSize: 3 * u, color: '#fff', lineHeight: 1.25,
                  marginBottom: 1.6 * u, textShadow: SH,
                }, S(price?.unit))] : []),
              ])] : []),

              ...(validity ? [box({
                background: gold, padding: `${0.8 * u}px ${2.6 * u}px`,
                marginBottom: 2.8 * u, borderRadius: 0.6 * u, maxWidth: 84 * u,
              }, [
                txt({
                  // 日期条是窄标签，长了就收字号，别把整条撑满画面
                  fontSize: Math.min(2.7, fitSize([validity], 78, 2.7)) * u,
                  fontWeight: 700, color: '#1b1207', whiteSpace: 'nowrap',
                }, validity),
              ])] : []),

              ...(highlights.length ? [box({
                alignSelf: 'stretch', alignItems: 'stretch',
                borderTopWidth: 1, borderTopStyle: 'solid',
                borderTopColor: 'rgba(255,255,255,0.3)',
                paddingTop: 2.2 * u,
              }, highlights.flatMap((h, i) => [
                ...(i ? [box({ width: 1, background: 'rgba(255,255,255,0.28)',
                               marginLeft: 1.2 * u, marginRight: 1.2 * u }, [])] : []),
                box({ flex: 1, justifyContent: 'center' }, [
                  txt({
                    fontSize: (highlights.length > 3 ? 2.5 : 2.8) * u,
                    color: 'rgba(255,255,255,0.96)', lineHeight: 1.5,
                    textAlign: 'center', textShadow: SH,
                  }, h),
                ]),
              ]))] : []),

              ...(footnote ? [txt({
                fontSize: 1.9 * u, color: 'rgba(255,255,255,0.62)',
                marginTop: 1.8 * u, textAlign: 'center', lineHeight: 1.5,
              }, footnote)] : []),
            ]),
          ],
        ) as never,
        {
          width: W, height: H,
          fonts: await getFonts((o.lang ?? 'zh-CN') as never,
                                (o.fontScheme ?? 'serif') as never) as never,
        },
      ),
      { fitTo: { mode: 'width', value: W } },
    ).render().asPng(),
  ).png().toBuffer()
}
