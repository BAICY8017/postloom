'use client'

// ============================================================
// 版式与风格的示意预览
//
// 之前选版式只能看到「7 页」两个字，选风格只能看到名字 ——
// 运营的原话是「版式在哪里预览」。
//
// 这里不做真渲染：真渲染要素材、要 AI 文案、要几十秒，选之前根本
// 等不起。画的是骨架示意 —— 页型顺序、文字对齐、装饰位置，
// 恰好就是版式和风格之间真正的差别。
// ============================================================

export interface PageDefLite { type: string; variant?: string; from?: string }

const PAGE_LABEL: Record<string, string> = {
  cover: '封面', overlay: '整图压字', split: '图文', stat: '数据', cta: '引导', endcard: '封底',
}

/** 一页的骨架缩略图 */
function PageThumb({ type, w = 34 }: { type: string; w?: number }) {
  const h = Math.round((w * 4) / 3)
  const photo = ['cover', 'overlay', 'split', 'endcard'].includes(type)
  const dark = ['cover', 'overlay', 'stat', 'endcard'].includes(type)
  return (
    <div style={{
      width: w, height: h, borderRadius: 3, position: 'relative', flexShrink: 0,
      border: '1px solid var(--line)', overflow: 'hidden',
      background: dark ? 'linear-gradient(160deg,#2b3a44,#4a4033)' : 'var(--panel)',
    }}>
      {type === 'split' && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '46%',
                      background: 'linear-gradient(160deg,#2b3a44,#4a4033)' }} />
      )}
      {/* 文字条 */}
      <div style={{
        position: 'absolute', left: 4, right: 4,
        top: type === 'cover' ? '38%' : type === 'split' ? '56%' : '52%',
        display: 'flex', flexDirection: 'column', gap: 2,
      }}>
        <div style={{ height: 3, width: '78%', background: dark || type === 'split'
          ? 'rgba(255,255,255,0.85)' : 'rgba(20,40,38,0.7)' }} />
        <div style={{ height: 3, width: '58%', background: dark || type === 'split'
          ? 'rgba(255,255,255,0.6)' : 'rgba(20,40,38,0.45)' }} />
      </div>
      {photo && !['split'].includes(type) && (
        <div style={{ position: 'absolute', bottom: 4, left: 4, right: 4, height: 2,
                      background: 'rgba(200,162,83,0.9)' }} />
      )}
      {type === 'stat' && (
        <div style={{ position: 'absolute', top: 6, left: 4, display: 'flex', gap: 2 }}>
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ width: 5, height: 7, background: '#c8a253', opacity: 0.9 }} />
          ))}
        </div>
      )}
    </div>
  )
}

/** 版式预览：把这套版式竖版会出哪几页，按顺序摆出来 */
export function TemplatePreview({ spec }: { spec?: Record<string, unknown> | null }) {
  const pages = (((spec?.pages as Record<string, unknown>)?.vertical) ?? []) as PageDefLite[]
  if (!pages.length) return null
  return (
    <div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
        {pages.map((p, i) => <PageThumb key={i} type={p.type} />)}
      </div>
      <div className="mute" style={{ fontSize: 10.5, marginTop: 5, lineHeight: 1.6 }}>
        {pages.map((p) => PAGE_LABEL[p.type] ?? p.type).join(' → ')}
      </div>
    </div>
  )
}

/**
 * 风格预览：画一张封面骨架，把这个风格的对齐/装饰/边框画出来。
 * 三个轴恰好是风格之间肉眼可辨的差别，示意图足够选型用。
 */
export function StylePreview({ anchor, align, accent, frame, w = 76 }: {
  anchor?: string; align?: string; accent?: string; frame?: string; w?: number
}) {
  const h = Math.round((w * 4) / 3)
  const left = align === 'left'
  const items = left ? 'flex-start' : 'center'
  return (
    <div style={{
      width: w, height: h, borderRadius: 4, position: 'relative', overflow: 'hidden',
      background: 'linear-gradient(165deg,#20303c 0%,#3a3326 60%,#171a1f 100%)',
      border: '1px solid var(--line)',
    }}>
      {frame === 'inset' && (
        <div style={{ position: 'absolute', inset: 5, border: '1px solid rgba(255,255,255,0.34)' }} />
      )}
      {frame === 'baseline' && (
        <div style={{ position: 'absolute', left: 8, right: 8, bottom: 7, height: 1,
                      background: 'rgba(255,255,255,0.36)' }} />
      )}
      {/* 刊头 */}
      <div style={{ position: 'absolute', top: 8, left: 8, right: 8,
                    display: 'flex', flexDirection: 'column', alignItems: items, gap: 2 }}>
        <div style={{ width: 7, height: 7, borderRadius: 99, background: '#c0392b' }} />
        <div style={{ width: 26, height: 2, background: 'rgba(255,255,255,0.75)' }} />
      </div>
      {/* 标题区 */}
      <div style={{
        // 标题落点是这些风格之间最大的差别，缩略图必须画出来，
        // 否则十六张卡片看上去一模一样
        position: 'absolute', left: 9, right: 9,
        top: anchor === 'bottom' ? '62%' : anchor === 'center' ? '42%' : '26%',
        display: 'flex', flexDirection: 'column', alignItems: items, gap: 3,
        ...(accent === 'block' ? { borderLeft: '3px solid #c8a253', paddingLeft: 5 } : {}),
      }}>
        {accent === 'rule' && <div style={{ width: 14, height: 2, background: '#c8a253' }} />}
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {accent === 'bracket' && <span style={{ color: '#fff', fontSize: 9, lineHeight: 1 }}>【</span>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: items }}>
            <div style={{ width: w * 0.5, height: 4, background: '#fff' }} />
            <div style={{ width: w * 0.66, height: 4, background: '#fff' }} />
          </div>
          {accent === 'bracket' && <span style={{ color: '#fff', fontSize: 9, lineHeight: 1 }}>】</span>}
        </div>
        {accent === 'rule' && <div style={{ width: 14, height: 2, background: '#c8a253' }} />}
      </div>
      {/* 底部信息 */}
      <div style={{ position: 'absolute', bottom: 12, left: 9, right: 9,
                    display: 'flex', flexDirection: 'column', alignItems: items, gap: 2 }}>
        <div style={{ width: w * 0.42, height: 3, background: 'rgba(255,255,255,0.9)' }} />
        <div style={{ width: w * 0.6, height: 2, background: 'rgba(255,255,255,0.5)' }} />
      </div>
    </div>
  )
}
