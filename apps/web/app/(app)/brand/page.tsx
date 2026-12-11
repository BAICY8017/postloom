'use client'

// ============================================================
// 品牌设置
//
// 品牌配置同时喂给两处：侧栏顶部，和渲染出的每一张图上的角标配色。
// 用量只报能亲自数清楚的数 —— 存储按库里登记的字节汇总，
// 数据库直接问 Postgres，AI 按 usage_record。都标明口径。
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback, checkedRead } from '../read-feedback'
import VideoEndcard from './video-endcard'

interface Tenant { id: string; name: string; slug: string; brand_config: Record<string, string> }
interface LogoInfo { key: string; url: string | null; hasAlpha?: boolean }

const SCHEMES = [
  { k: 'sans', l: '思源黑体', h: '中性、稳。信息量大的版面不会喧宾夺主' },
  { k: 'serif', l: '思源宋体', h: '编辑感、有分量。适合讲究、偏高端的调性' },
  { k: 'smiley', l: '得意黑', h: '有力、微斜，小红书封面最常见的那种。繁中与英文自动回落黑体' },
  { k: 'wenkai', l: '霞鹜文楷', h: '手写楷体，温润有人味。讲故事、生活感的调性，简繁日都支持' },
  { k: 'huangyou', l: '庆科黄油体', h: '圆润俏皮，亲子、轻松话题。只有简中，其余回落黑体' },
]
interface Usage {
  storage: {
    materialBytes: number; materialCount: number
    renderCount: number; renderBytesEstimated: number; avgRenderBytes: number
  }
  database: { bytes: number | null; error: string | null; rows: Record<string, number> }
  ai: {
    days: number; totalTokens: number; totalCalls: number
    byScope: { scope: string; tokens: number; calls: number; ms: number }[]
  }
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`
const SCOPE: Record<string, string> = {
  image_tag: '素材打标', copy_draft: '起草文案',
  copy_caption: '各号正文', topic_suggest: '选题建议',
}

const FIELDS: { k: string; l: string; hint: string; ph: string }[] = [
  { k: 'siteTitle', l: '网站标题', hint: '浏览器标签页上显示的名字', ph: '我的内容工作台' },
  { k: 'badge', l: '图上角标文字', hint: '每张图左上角那行小字。传了 logo 也可以两个都留', ph: '品牌短句' },
  { k: 'logoText', l: '侧栏图标字', hint: '一到两个字', ph: '营' },
  { k: 'main', l: '主色', hint: '侧栏高亮、小标、按钮', ph: '#0b6b6b' },
  { k: 'deep', l: '深色底', hint: '数据页背景', ph: '#0d3b3b' },
  { k: 'light', l: '浅色块', hint: '引导框、对比块底色', ph: '#e8f3f1' },
  { k: 'gold', l: '强调色', hint: '封面眉标、分隔线、数字', ph: '#c9a227' },
  { k: 'watermark', l: '封面水印', hint: '整图压字版式底部那行大字，会自动加上短横线', ph: '品牌名称' },
  { k: 'subtitleEn', l: '英文副标', hint: '水印下面那行小字', ph: 'Brand tagline' },
  { k: 'keywords', l: '关键词条', hint: '封面最底部那行，用 | 分隔', ph: '关键词一 | 关键词二' },
  { k: 'slogan', l: '宣传语', hint: 'AI 生图时合成到图上的那句话', ph: '一句话介绍品牌' },
  { k: 'badgeEn', l: '英文品牌角标', hint: '英文成品专用；留空时只沿用原有英文角标，不自动翻译中文', ph: 'Your Brand' },
  { k: 'keywordsEn', l: '英文关键词条', hint: '英文成品专用，用 | 分隔；留空时不印中文关键词', ph: 'Keyword one | Keyword two' },
  { k: 'sloganEn', l: '英文宣传语', hint: '使用已经确认的英文口径；留空时不印中文宣传语', ph: 'A short brand introduction.' },
  { k: 'qrCaption', l: '二维码旁的字', hint: '二维码上方那行小字', ph: '扫码了解更多' },
  { k: 'website', l: '网站地址', hint: 'AI 生图时排进底部品牌区', ph: 'example.com' },
  { k: 'contactLink', l: '统一联系链接（视频正文）', hint: '与官网分开保存。海报视频勾选后原样插入正文，不会自动放进画面', ph: 'https://example.com/contact' },
  { k: 'letterhead', l: '抬头', hint: '导出物料上的公司抬头，选填', ph: '' },
]

const BASIC_FIELDS = ['main', 'badge', 'website']

export default function BrandPage() {
  const {read,failed}=useReadFeedback()
  const [t, setT] = useState<Tenant | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [u, setU] = useState<Usage | null>(null)
  const [usageState, setUsageState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [logos, setLogos] = useState<Record<string, LogoInfo | null>>({})

  const load = useCallback(async () => {
    await read(async()=>{
    const a = await checkedRead('/api/brand')
    setT(a.tenant ?? null); setCanEdit(Boolean(a.canEdit))
    setLogos(a.logos ?? {})
    })
  }, [read])
  useEffect(() => { void load() }, [load])

  async function loadUsage() {
    if (usageState === 'loading' || u) return
    setUsageState('loading')
    try {
      setU(await checkedRead('/api/usage'))
      setUsageState('idle')
    } catch {
      setUsageState('failed')
    }
  }

  async function save() {
    if (!t) return
    setBusy(true); setMsg(null)
    const r = await fetch('/api/brand', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: t.name, brand_config: t.brand_config }),
    })
    const j = await r.json().catch(() => ({})); setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '保存失败' }); return }
    setMsg({ ok: true, text: '已保存。侧栏刷新后更新，图上的角标下次渲染生效' })
  }

  const set = (k: string, v: string) =>
    t && setT({ ...t, brand_config: { ...t.brand_config, [k]: v } })

  function renderField(f: (typeof FIELDS)[number]) {
    const value = t?.brand_config[f.k] ?? ''
    return <div key={f.k}>
      <label style={S.label} htmlFor={f.k}>{f.l}</label>
      <div style={S.hint}>{f.hint}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input id={f.k} className="input" placeholder={f.ph} disabled={!canEdit}
          value={value} onChange={e => set(f.k, e.target.value)} />
        {['main', 'deep', 'light', 'gold'].includes(f.k) && <span style={{ ...S.swatch, background: value || f.ph }} />}
      </div>
    </div>
  }

  if (!t) return <div className="mute" style={{ padding: 40, textAlign: 'center' }}>{failed?<ReadFeedback failed retry={()=>void load()}/>:'载入中…'}</div>

  const s = u?.storage
  const totalStore = s ? s.materialBytes + s.renderBytesEstimated : 0

  return (
    <div style={{ maxWidth: 860 }}>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <h1 style={S.h1}>品牌设置</h1>
      <p className="mute" style={{ fontSize: 13, marginTop: 4, marginBottom: 18, lineHeight: 1.6 }}>
        设置工作区名称、主色与成品上的品牌标识。
      </p>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 12 }}>
          {msg.text}
        </div>
      )}

      <div style={S.card}>
        <div style={S.cardHead}>
          <span style={S.title}>品牌信息</span>
          <div style={{ flex: 1 }} />
          {canEdit && (
            <button className="btn btn-primary" disabled={busy} onClick={save}>
              {busy ? '保存中…' : '保存'}
            </button>
          )}
        </div>
        {!canEdit && (
          <div className="alert alert-info" style={{ fontSize: 12, marginBottom: 12 }}>
            只有管理员能改品牌信息。
          </div>
        )}

        <label style={S.label}>品牌名称<span className="mute">　显示在侧栏顶部</span></label>
        <input className="input" style={{ maxWidth: 300, marginBottom: 14 }} disabled={!canEdit}
          value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} />

        <div style={S.grid}>{FIELDS.filter(field => BASIC_FIELDS.includes(field.k)).map(renderField)}</div>
        <details style={{ marginTop: 16 }}>
          <summary style={S.summary}>更多品牌选项</summary>
          <div style={{ ...S.grid, marginTop: 12 }}>{FIELDS.filter(field => !BASIC_FIELDS.includes(field.k)).map(renderField)}</div>
        </details>
      </div>

      <VideoEndcard url={logos.video_endcard?.url} canEdit={canEdit} onSaved={async () => {
        // 上传封底不覆盖上方尚未保存的联系链接或宣传语。
        const r = await fetch('/api/brand'), data = await r.json()
        if (!r.ok) throw new Error('封底预览读取失败，请刷新')
        setLogos(data.logos || {})
      }} />
      {/* logo。放在品牌信息之后、用量之前 —— 它属于品牌，不属于用量 */}
      <div style={S.card}>
        <div style={S.title}>图上 logo</div>
        <div style={S.hint}>
          角标默认是「金色圆点 + 一行字」，传了 logo 就换成真 logo。
          <b>要传两版</b>：一张图上既有压在照片的白字区、也有白底文字面，
          白 logo 压在白底上会消失。请用带透明通道的 PNG。
          <br />
          <b>二维码</b>分渠道各传一张（企业微信 / LINE / WhatsApp）：做内容时按投放平台勾选，
          勾了哪个就把哪个叠到成品底部并带渠道标签。
          注意二维码<b>不会</b>被抠白底 —— 白边是二维码的一部分，抠掉就扫不出来了。
        </div>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          {([['light', '浅色版', '压在照片上，通常是白色', '#26333a'],
             ['dark', '深色版', '用在白底文字面上', '#f3f5f4'],
             ['qr', '企业微信二维码', '生图时按勾选叠到底部，原图上传别裁白边', '#ffffff'],
             ['qr_line', 'LINE 二维码', '面向使用 LINE 的受众时用', '#ffffff'],
             ['qr_whatsapp', 'WhatsApp 二维码', '英文号 / 海外客户用', '#ffffff']] as const)
            .map(([slot, l, h, bg]) => (
            <div key={slot}>
              <div style={{ fontSize: 12, fontWeight: 600 }}>{l}</div>
              <div className="mute" style={{ fontSize: 10.5, margin: '2px 0 6px' }}>{h}</div>
              <div style={{ ...S.logoBox, background: bg }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {logos[slot]?.url
                  ? <img src={logos[slot]!.url!} alt="" style={S.logoImg} />
                  : <span style={{ fontSize: 11, color: '#8a9a97' }}>未上传</span>}
              </div>
              {canEdit && (
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    {busy ? '处理中…' : '上传'}
                    <input type="file" accept="image/png,image/webp,image/jpeg" hidden
                      onChange={async (e) => {
                        const f = e.target.files?.[0]
                        e.target.value = ''
                        if (!f) return
                        setBusy(true); setMsg(null)
                        const fd = new FormData()
                        fd.append('slot', slot); fd.append('file', f)
                        const r = await fetch('/api/brand/logo', { method: 'POST', body: fd })
                        const j = await r.json().catch(() => ({}))
                        setBusy(false)
                        if (!r.ok) { setMsg({ ok: false, text: j.error ?? '上传失败' }); return }
                        setMsg({
                          ok: true,
                          text: j.hasAlpha
                            ? 'logo 已更新，下次渲染生效'
                            : 'logo 已更新。但这张图没有透明通道 —— 压在照片上会是一个方块，建议换带透明的 PNG',
                        })
                        await load()
                      }} />
                  </label>
                  {logos[slot] && (
                    <button className="btn btn-sm" disabled={busy} onClick={async () => {
                      setBusy(true)
                      await fetch(`/api/brand/logo?slot=${slot}`, { method: 'DELETE' })
                      setBusy(false); await load()
                    }}>移除</button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 标题字体 */}
      <div style={S.card}>
        <div style={S.title}>标题字体</div>
        <div style={S.hint}>
          只换标题。正文和小字一律用黑体 —— 宋体压在照片上小字号会糊，
          而且衬线标题配无衬线正文本来就是经典搭配。账号可以各自覆盖。
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {SCHEMES.map((sc) => {
            const on = (t.brand_config?.fontScheme ?? 'sans') === sc.k
            return (
              <button key={sc.k} disabled={!canEdit}
                style={{ ...S.scheme, ...(on ? S.schemeOn : {}) }}
                onClick={() => set('fontScheme', sc.k)}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  {sc.l}{on && <span style={{ color: 'var(--accent)', marginLeft: 6 }}>✓</span>}
                </div>
                <div className="mute" style={{ fontSize: 10.5, marginTop: 3, lineHeight: 1.5 }}>{sc.h}</div>
              </button>
            )
          })}
        </div>
        <div className="mute" style={{ fontSize: 11, marginTop: 8 }}>
          选完记得点上面「保存」。
        </div>
      </div>

      <details style={S.card} onToggle={event => { if (event.currentTarget.open) void loadUsage() }}>
        <summary style={S.summary}>资源用量</summary>
        {usageState === 'loading' && <p role="status">正在读取用量…</p>}
        {usageState === 'failed' && <p role="status">暂时无法读取用量。 <button className="btn btn-sm" onClick={() => void loadUsage()}>重试</button></p>}
        {u && <div style={{ marginTop: 12 }}>
          <div style={S.card}>
            <div style={S.title}>存储</div>
            <div style={S.hint}>
              按库里登记的字节汇总。素材是上传时记的真实大小；
              渲染成品没有逐张记，用实测均值 {(u.storage.avgRenderBytes / 1024).toFixed(0)}KB 估算。
              和账单口径不完全一致，用来看趋势和找异常。
            </div>
            <div style={S.metrics}>
              <Metric n={mb(s!.materialBytes)} l="素材原图" sub={`${s!.materialCount} 张`} />
              <Metric n={mb(s!.renderBytesEstimated)} l="渲染成品（估）" sub={`${s!.renderCount} 张`} />
              <Metric n={mb(totalStore)} l="存储合计（估）" accent />
            </div>
          </div>

          <div style={S.card}>
            <div style={S.title}>数据库</div>
            <div style={S.hint}>
              直接问 Postgres 要的真实体积，含索引和系统表。
            </div>
            <div style={S.metrics}>
              <Metric
                n={u.database.bytes != null ? mb(u.database.bytes) : '取不到'}
                l="数据库体积" sub={u.database.error ?? '含索引和系统表'} accent />
              {Object.entries(u.database.rows).map(([k, v]) => (
                <Metric key={k} n={String(v)} l={k} sub="行" />
              ))}
            </div>
          </div>

          <div style={S.card}>
            <div style={S.title}>AI 用量 · 最近 {u.ai.days} 天</div>
            <div style={S.hint}>
              按用途分开，看清哪个环节最贵。打标是一次性成本，
              文案是每条内容都要付的。
            </div>
            <div style={S.metrics}>
              <Metric n={u.ai.totalTokens.toLocaleString()} l="Token 合计" sub={`${u.ai.totalCalls} 次调用`} accent />
            </div>
            {u.ai.byScope.length > 0 && (
              <table style={S.table}>
                <thead>
                  <tr>
                    <th style={S.th}>用途</th><th style={S.thR}>调用</th>
                    <th style={S.thR}>Token</th><th style={S.thR}>平均耗时</th>
                  </tr>
                </thead>
                <tbody>
                  {u.ai.byScope.map((x) => (
                    <tr key={x.scope}>
                      <td style={S.td}>{SCOPE[x.scope] ?? x.scope}</td>
                      <td style={S.tdR}>{x.calls}</td>
                      <td style={S.tdR}>{x.tokens.toLocaleString()}</td>
                      <td style={S.tdR}>{x.calls ? (x.ms / x.calls / 1000).toFixed(1) : 0}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>}
      </details>
    </div>
  )
}

function Metric({ n, l, sub, accent }: { n: string; l: string; sub?: string; accent?: boolean }) {
  return (
    <div style={S.metric}>
      <div style={{ fontSize: 19, fontWeight: 700, color: accent ? 'var(--accent)' : 'inherit' }}>{n}</div>
      <div style={{ fontSize: 12, marginTop: 2 }}>{l}</div>
      {sub && <div className="mute" style={{ fontSize: 11, marginTop: 1 }}>{sub}</div>}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  h1: { fontSize: 20, fontWeight: 700 },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 16, marginBottom: 14 },
  cardHead: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 },
  summary: { cursor: 'pointer', fontWeight: 600 },
  title: { fontSize: 14, fontWeight: 700 },
  label: { display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 3 },
  hint: { fontSize: 11, color: 'var(--mute)', lineHeight: 1.6, marginBottom: 8 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 },
  swatch: { width: 26, height: 26, borderRadius: 5, border: '1px solid var(--line)', flexShrink: 0 },
  logoBox: {
    width: 190, height: 74, borderRadius: 7, border: '1px solid var(--line)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 10,
  },
  logoImg: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' },
  scheme: {
    textAlign: 'left', padding: '10px 13px', borderRadius: 8, cursor: 'pointer',
    border: '2px solid var(--line)', background: 'var(--bg)', color: 'inherit', maxWidth: 220,
  },
  schemeOn: { borderColor: 'var(--accent)' },
  metrics: { display: 'flex', gap: 10, flexWrap: 'wrap', margin: '10px 0' },
  metric: { background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 14px', minWidth: 116 },
  table: { width: '100%', borderCollapse: 'collapse', marginTop: 6, fontSize: 12.5 },
  th: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--line)', fontSize: 11, color: 'var(--mute)', fontWeight: 600 },
  thR: { textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid var(--line)', fontSize: 11, color: 'var(--mute)', fontWeight: 600 },
  td: { padding: '6px 8px', borderBottom: '1px solid var(--line)' },
  tdR: { padding: '6px 8px', borderBottom: '1px solid var(--line)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
}
