'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { REGION_MAX } from '@/lib/materials/region'

interface Material {
  id: string
  kind: 'image' | 'video' | 'audio' | 'font'
  title: string
  storage_key: string
  url: string | null
  license_note?: string | null
  width: number | null
  height: number | null
  duration_ms: number | null
  size_bytes: number | null
  tags: string[]
  region: string | null
  season: string | null
  subject: string[] | null
  source: 'own' | 'licensed' | 'supplier' | 'customer' | 'stock' | 'external' | 'unknown' | 'generated'
  usable: boolean
  portrait_consent: boolean
  used_count: number
  last_used_at: string | null
  created_at: string
  // AI 打标
  ai_status: 'pending' | 'running' | 'done' | 'failed' | 'skipped'
  ai_error: string | null
  ai_is_travel_asset: boolean | null
  ai_reject_reason: string | null
  ai_appeal: number | null
  ai_appeal_note: string | null
  gen_meta?: { content_id?: string; ref_ids?: string[]; prompt?: string; model?: string } | null
  ai_orientation: string | null
  ai_subject_pos: string | null
  ai_clear_zones: string[] | null
  ai_luminance: Record<string, string> | null
  ai_text_safe: boolean | null
  ai_busyness: number | null
  ai_quality: number | null
  ai_quality_note: string | null
  ai_scene: string | null
  ai_landmark: string | null
  ai_time_of_day: string | null
  ai_weather: string | null
  ai_mood: string[] | null
  ai_keywords: string[] | null
  ai_dominant_colors: string[] | null
  ai_has_face: boolean | null
  ai_face_count: number | null
  ai_has_plate: boolean | null
  ai_has_thirdparty_logo: boolean | null
}

const AI_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '待打标', cls: 'tag-mute' },
  running: { label: '打标中', cls: 'tag-info' },
  done:    { label: '',       cls: '' },
  failed:  { label: '打标失败', cls: 'tag-warn' },
  skipped: { label: '已跳过', cls: 'tag-mute' },
}

const SEASONS = ['春', '夏', '秋', '冬', '全季']
const SUBJECTS = ['人物','产品','美食','空间','门店','街景','自然','城市','夜景','活动','亲子','住宿','交通','细节','客户案例']

const SOURCES: Record<Material['source'], { label: string; cls: string }> = {
  licensed: { label: '已授权素材', cls: 'tag-ok' },
  own:      { label: '自有拍摄',   cls: 'tag-ok' },
  supplier: { label: '供应商授权', cls: 'tag-accent' },
  customer: { label: '客户返图',   cls: 'tag-purple' },
  stock:    { label: '正版图库',   cls: 'tag-info' },
  external: { label: '外部来源',   cls: 'tag-danger' },
  unknown:  { label: '来源待登记', cls: 'tag-danger' },
  generated: { label: 'AI 生成', cls: 'tag-danger' },
}

export default function MaterialsPage() {
  const [items, setItems] = useState<Material[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [page,setPage]=useState(0)
  const requestNumber=useRef(0)
  const abortList=useRef<AbortController|null>(null)
  const PAGE_SIZE=24
  const [q, setQ] = useState('')
  const [region, setRegion] = useState<string | null>(null)
  // 地区没有固定词表：筛选项和输入建议都来自图库里已经标过的值，
  // 换一个国家、换一个行业的团队看到的就是他们自己的地区
  const [regions, setRegions] = useState<string[]>([])
  const [batchRegion, setBatchRegion] = useState('')
  const [season, setSeason] = useState<string | null>(null)
  const [subject, setSubject] = useState<string | null>(null)
  const [onlyUnusable, setOnlyUnusable] = useState(false)
  const [onlyNotTravel, setOnlyNotTravel] = useState(false)
  const [onlyDull, setOnlyDull] = useState(false)
  const [onlyGen, setOnlyGen] = useState(false)
  const [sourceFilter,setSourceFilter]=useState('')
  const [uploadSource,setUploadSource]=useState('licensed')
  const [sel, setSel] = useState<Material | null>(null)
  // 批量模式：点卡片是勾选不是打开详情
  const [batch, setBatch] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [batchBusy, setBatchBusy] = useState(false)
  const [zoom, setZoom] = useState<string | null>(null)
  // 相似图分组
  const [simGroups, setSimGroups] = useState<{
    keep: string
    items: { id: string; title: string; url: string | null; width: number | null
             height: number | null; size_bytes: number | null; used_count: number
             ai_quality: number | null }[]
  }[] | null>(null)
  const [simBusy, setSimBusy] = useState(false)
  const [simPicked, setSimPicked] = useState<Set<string>>(new Set())

  async function findSimilar() {
    setSimBusy(true); setMsg(null)
    const r = await fetch('/api/materials/similar')
    const j = await r.json().catch(() => ({}))
    setSimBusy(false)
    if (!r.ok) { setMsg({ kind: 'err', text: j.error ?? '扫描失败' }); return }
    setSimGroups(j.groups ?? [])
    // 默认勾上「建议删除」的：每组除了保留那张之外的全部
    const pre = new Set<string>()
    for (const g of j.groups ?? []) {
      for (const it of g.items) if (it.id !== g.keep) pre.add(it.id)
    }
    setSimPicked(pre)
    if (!(j.groups ?? []).length) {
      setMsg({ kind: 'ok', text: `扫了 ${j.scanned} 张，没有发现相似重复` })
    }
  }

  async function deleteSimilar() {
    if (!simPicked.size) return
    setSimBusy(true)
    const r = await fetch('/api/materials/batch', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [...simPicked], action: 'delete' }),
    })
    const j = await r.json().catch(() => ({}))
    setSimBusy(false)
    setMsg(r.ok
      ? { kind: 'ok', text: `已删 ${j.deleted} 张${j.skippedInUse ? `，${j.skippedInUse} 张被引用着跳过` : ''}` }
      : { kind: 'err', text: j.error ?? '删除失败' })
    setSimGroups(null); setSimPicked(new Set())
    await load()
  }
  const [upload, setUpload] = useState<{ done: number; total: number } | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [tagging, setTagging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async (quiet=false) => {
    abortList.current?.abort()
    const controller=new AbortController();abortList.current=controller
    const request=++requestNumber.current
    if(!quiet)setLoading(true)
    const p = new URLSearchParams({view:'library',regions:'1',limit:String(PAGE_SIZE),offset:String(page*PAGE_SIZE)})
    if (q) p.set('q', q)
    if (region) p.set('region', region)
    if (season) p.set('season', season)
    if (subject) p.set('subject', subject)
    if (onlyUnusable) p.set('usable', 'false')
    if (onlyNotTravel) p.set('not_travel', '1')
    if (onlyDull) p.set('dull', '1')
    if (sourceFilter)p.set('source',sourceFilter)
    if (onlyGen) p.set('source', 'generated')
    try {
      const r = await fetch(`/api/materials?${p}`,{signal:controller.signal})
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      if(request!==requestNumber.current)return
      if(page>0&&!j.materials?.length&&j.total>0){setPage(Math.max(0,Math.ceil(j.total/PAGE_SIZE)-1));return}
      setItems(j.materials); setTotal(j.total)
      if (Array.isArray(j.regions)) setRegions(j.regions)
    } catch (e) {
      if(controller.signal.aborted||request!==requestNumber.current)return
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : '加载失败' })
    } finally {
      if(request===requestNumber.current)setLoading(false)
    }
  }, [q, region, season, subject, onlyUnusable, onlyNotTravel, onlyDull, onlyGen,page,sourceFilter])

  useEffect(() => {setPage(0);setPicked(new Set())},[q,region,season,subject,onlyUnusable,onlyNotTravel,onlyDull,onlyGen,sourceFilter])
  useEffect(() => { const t = setTimeout(() => void load(), q ? 250 : 0); return () => {clearTimeout(t);abortList.current?.abort()} }, [load,q])

  async function doUpload(files: FileList) {
    const all = Array.from(files)
    // PDF 走服务端拆页，图片走浏览器直传 —— 两条路分开
    const pdfs = all.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf')
    const list = all.filter((f) => !pdfs.includes(f))

    if (pdfs.length) {
      setUpload({ done: 0, total: pdfs.length }); setMsg(null)
      let pages = 0
      for (let i = 0; i < pdfs.length; i++) {
        const fd = new FormData()
        fd.append('file', pdfs[i]);fd.append('source',uploadSource)
        const r = await fetch('/api/materials/pdf', { method: 'POST', body: fd })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) {
          setUpload(null)
          setMsg({ kind: 'err', text: `${pdfs[i].name}：${j.error ?? '拆页失败'}` })
          return
        }
        pages += j.created ?? 0
        setUpload({ done: i + 1, total: pdfs.length })
      }
      setUpload(null)
      setMsg({ kind: 'ok', text: `PDF 已拆成 ${pages} 张图入库，正在自动打标` })
      await load()
      if (!list.length) return
    }

    // 批量导入：按 50 张一批签名，每批 5 路并发直传 R2。
    // 单张失败只记名字不中断 —— 传三百张时因为第 41 张断网
    // 就全部重来，谁也受不了。每批传完立即登记，中途关页面
    // 已登记的照样进入打标队列。
    const CHUNK = 50
    const PARALLEL = 5
    setUpload({ done: 0, total: list.length }); setMsg(null)
    let okCount = 0
    let dupCount = 0
    const failed: string[] = []
    try {
      for (let c = 0; c < list.length; c += CHUNK) {
        const chunk = list.slice(c, c + CHUNK)
        const pres = await fetch('/api/materials/upload-url', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            files: chunk.map((f) => ({ name: f.name, type: f.type, size: f.size })),
          }),
        })
        const pj = await pres.json().catch(() => ({}))
        if (!pres.ok) {
          failed.push(...chunk.map((f) => f.name))
          setUpload({ done: c + chunk.length, total: list.length })
          continue
        }

        const slots = pj.files as { id: string; key: string; uploadUrl: string }[]
        const done: Record<string, unknown>[] = []
        let idx = 0
        await Promise.all(
          Array.from({ length: Math.min(PARALLEL, chunk.length) }, async () => {
            for (;;) {
              const i = idx++
              if (i >= chunk.length) return
              const f = chunk[i]; const slot = slots[i]
              try {
                const put = await fetch(slot.uploadUrl, {
                  method: 'PUT', body: f, headers: { 'content-type': f.type },
                })
                if (!put.ok) throw new Error()
                const dim = await readSize(f)
                const hash = await sha256(f)
                done.push({
                  id: slot.id, key: slot.key, title: f.name.replace(/\.[^.]+$/, ''),
                  mime: f.type, size: f.size, hash, ...dim,
                })
              } catch {
                failed.push(f.name)
              }
              setUpload((u) => u ? { ...u, done: u.done + 1 } : u)
            }
          }),
        )

        if (done.length) {
          const reg = await fetch('/api/materials', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ items: done, source:uploadSource }),
          })
          const rj = await reg.json().catch(() => ({}))
          if (reg.ok) { okCount += rj.created ?? 0; dupCount += rj.duplicated ?? 0 }
          else failed.push(...done.map((d) => String(d.title)))
        }
      }

      const bits = [`已入库 ${okCount} 张`]
      if (dupCount) bits.push(`跳过 ${dupCount} 张重复`)
      if (failed.length) bits.push(`失败 ${failed.length} 张（${failed.slice(0, 3).join('、')}${failed.length > 3 ? ' 等' : ''}，重新选中它们再传即可）`)
      setMsg({
        kind: failed.length ? 'err' : 'ok',
        text: `${bits.join('，')}。打标在服务器排队进行，关掉页面也会继续。`,
      })
      await load()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : '上传失败' })
    } finally {
      setUpload(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function doBatch(
    action: 'set' | 'retag' | 'delete',
    patch?: { region?: string; season?: string; usable?: boolean; source?: string },
  ) {
    if (!picked.size) return
    setBatchBusy(true); setMsg(null)
    const r = await fetch('/api/materials/batch', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [...picked], action, patch }),
    })
    const j = await r.json().catch(() => ({}))
    setBatchBusy(false)
    if (!r.ok) { setMsg({ kind: 'err', text: j.error ?? '操作失败' }); return }
    if (action === 'delete') {
      setMsg({
        kind: 'ok',
        text: `已删除 ${j.deleted} 张` +
          (j.skippedInUse ? `，${j.skippedInUse} 张被内容引用着、跳过没删` : ''),
      })
      setPicked(new Set())
    } else if (action === 'retag') {
      setMsg({ kind: 'ok', text: `${j.queued} 张已排进打标队列，服务器后台自动处理` })
    } else {
      setMsg({ kind: 'ok', text: `已更新 ${j.updated} 张（区域/季节已锁定，重新打标不会覆盖）` })
    }
    await load()
  }

  async function tagBatch() {
    setTagging(true); setMsg(null)
    try {
      const r = await fetch('/api/materials/tag-batch', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ limit: 20 }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      setMsg(j.total === 0
        ? { kind: 'ok', text: '没有待打标的素材。' }
        : { kind: 'ok', text: `打标完成 ${j.done} 张${j.failed ? `，失败 ${j.failed} 张` : ''}。` })
      await load()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : '打标失败' })
    } finally { setTagging(false) }
  }

  // 有素材在打标时自动轮询刷新
  useEffect(() => {
    if (!items.some((m) => m.ai_status === 'running' || m.ai_status === 'pending')) return
    const t = setInterval(() => {if(document.visibilityState==='visible')void load(true)}, 8000)
    return () => clearInterval(t)
  }, [items, load])

  const unusable = items.filter((m) => !m.usable).length
  const notTravel = items.filter((m) => m.ai_is_travel_asset === false).length
  const pending = items.filter((m) => m.ai_status === 'pending' || m.ai_status === 'running').length

  return (
    <>
      <div className="page-head">
        <div>
          <h1>图库</h1>
        </div>
        <div className="sub">
          共 {total} 张
          {unusable > 0 && <span style={{ color: 'var(--danger)' }}> · {unusable} 张来源待登记</span>}
        </div>
        <div className="actions">
          <input
            ref={fileRef} type="file" multiple accept="image/*,video/mp4,video/quicktime,application/pdf,.pdf" hidden
            onChange={(e) => e.target.files?.length && doUpload(e.target.files)}
          />
          <button className="btn" onClick={findSimilar} disabled={simBusy}>
            {simBusy ? <><span className="spin" /> 扫描中…</> : '⧉ 查相似'}
          </button>
          <button className="btn" onClick={() => { setBatch(!batch); setPicked(new Set()) }}>
            {batch ? '退出批量' : '☑ 批量管理'}
          </button>
          <button className="btn" onClick={tagBatch} disabled={tagging || !!upload}>
            {tagging ? <><span className="spin" /> 打标中…</> : '⚡ AI 打标待处理'}
          </button>
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={!!upload}>
            {upload ? <><span className="spin" /> {upload.done}/{upload.total}</> : '＋ 上传图片 / 视频 / PDF'}
          </button>
        </div>
      </div>

      {msg && (
        <div className={`alert alert-${msg.kind === 'ok' ? 'ok' : 'danger'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {notTravel > 0 && !msg && !onlyNotTravel && (
        <div className="alert alert-danger" style={{ marginBottom: 14 }}>
          <b>{notTravel} 张被 AI 判定为无关素材</b>（截图、发票、文档等），不会被自动配图选中。
          <button className="btn btn-sm" style={{ marginLeft: 10 }}
            onClick={() => setOnlyNotTravel(true)}>
            只看这些
          </button>
          <span className="mute" style={{ marginLeft: 8, fontSize: 12 }}>
            点开任意一张可看判定原因，误判能一键放行
          </span>
        </div>
      )}

      {onlyNotTravel && (
        <div className="alert alert-info" style={{ marginBottom: 14 }}>
          <b>正在只看「无关素材」</b>。点开查看 AI 给的判定原因，确属误判就放行。
          <button className="btn btn-sm btn-ghost" style={{ marginLeft: 10 }}
            onClick={() => setOnlyNotTravel(false)}>
            退出筛选
          </button>
        </div>
      )}

      {pending > 0 && !msg && (
        <div className="alert alert-info" style={{ marginBottom: 14 }}>
          <span className="spin" /> <b>{pending} 张正在 AI 打标</b>，完成后会自动刷新。
        </div>
      )}

      {unusable > 0 && !msg && (
        <div className="alert alert-warn" style={{ marginBottom: 14 }}>
          <b>{unusable} 张素材已标记为不可用</b>，不会进入自动选材。多数是 AI 判定的截图、
          单据或废片；判错了可以点开那张手动改回可用。
        </div>
      )}

      {batch && (
        <div style={S.batchBar}>
          <strong style={{ fontSize: 13 }}>已选 {picked.size} 张</strong>
          <button className="btn btn-sm" onClick={() => setPicked(new Set(items.map((m) => m.id)))}>
            全选本页 {items.length}
          </button>
          <button className="btn btn-sm" onClick={() => setPicked(new Set())}>清空</button>
          <span style={{ width: 1, height: 18, background: 'var(--line)' }} />

          <select className="select" aria-label="批量登记素材来源" style={{maxWidth:140,height:30,fontSize:12}} defaultValue="" disabled={!picked.size||batchBusy} onChange={e=>{if(e.target.value){void doBatch('set',{source:e.target.value});e.target.value=''}}}><option value="">登记来源…</option>{Object.entries(SOURCES).map(([v,s])=><option key={v} value={v}>{s.label}</option>)}</select>
          {/* 手填 + 已有值建议：下拉只能选现成的，新地区就永远加不进来 */}
          <form style={{ display: 'flex', gap: 4, alignItems: 'center' }}
            onSubmit={(e) => {
              e.preventDefault()
              const v = batchRegion.trim()
              if (v) { void doBatch('set', { region: v }); setBatchRegion('') }
            }}>
            <input className="input" list="material-regions" aria-label="批量设置区域"
              style={{ maxWidth: 130, height: 30, fontSize: 12 }} maxLength={REGION_MAX}
              placeholder="设区域…" value={batchRegion} disabled={!picked.size || batchBusy}
              onChange={(e) => setBatchRegion(e.target.value)} />
            <button className="btn btn-sm" type="submit"
              disabled={!picked.size || batchBusy || !batchRegion.trim()}>设为该区域</button>
          </form>
          <select className="select" style={{ maxWidth: 110, height: 30, fontSize: 12 }}
            defaultValue="" disabled={!picked.size || batchBusy}
            onChange={(e) => { if (e.target.value) { void doBatch('set', { season: e.target.value }); e.target.value = '' } }}>
            <option value="">设季节…</option>
            {SEASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button className="btn btn-sm" disabled={!picked.size || batchBusy}
            onClick={() => void doBatch('set', { usable: true })}>标为可用</button>
          <button className="btn btn-sm" disabled={!picked.size || batchBusy}
            onClick={() => void doBatch('set', { usable: false })}>标为不可用</button>
          <button className="btn btn-sm" disabled={!picked.size || batchBusy}
            title="覆盖旧标签重新识别。人工锁定过的区域季节不会被覆盖"
            onClick={() => void doBatch('retag')}>重新打标</button>
          <div style={{ flex: 1 }} />
          <button className="btn btn-sm" style={{ color: '#b4442e' }}
            disabled={!picked.size || batchBusy}
            onClick={() => void doBatch('delete')}>
            {batchBusy ? '处理中…' : '删除'}
          </button>
        </div>
      )}

      {simGroups && simGroups.length > 0 && (
        <div style={S.simPanel}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <strong style={{ fontSize: 13 }}>发现 {simGroups.length} 组相似图</strong>
            <span className="mute" style={{ fontSize: 11 }}>
              每组已按「被引用 &gt; 分辨率 &gt; 质量」预选了建议删除的，勾选可改
            </span>
            <div style={{ flex: 1 }} />
            <button className="btn btn-sm" onClick={() => { setSimGroups(null); setSimPicked(new Set()) }}>收起</button>
            <button className="btn btn-sm" style={{ color: '#fff', background: '#b4442e', borderColor: '#b4442e' }}
              disabled={!simPicked.size || simBusy} onClick={deleteSimilar}>
              {simBusy ? '删除中…' : `删除选中 ${simPicked.size} 张`}
            </button>
          </div>
          {simGroups.map((g, gi) => (
            <div key={gi} style={S.simGroup}>
              {g.items.map((it) => {
                const del = simPicked.has(it.id)
                return (
                  <div key={it.id} style={{ ...S.simCard, ...(del ? S.simCardDel : {}) }}
                    onClick={() => {
                      const n = new Set(simPicked)
                      if (n.has(it.id)) n.delete(it.id); else n.add(it.id)
                      setSimPicked(n)
                    }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {it.url ? <img src={it.url} alt="" style={S.simImg} /> : <div style={S.noimg}>—</div>}
                    <div style={S.simMeta}>
                      <span>{it.width}×{it.height} · {((it.size_bytes ?? 0) / 1048576).toFixed(1)}MB</span>
                      {it.id === g.keep && !del && <span style={S.keepTag}>建议保留</span>}
                      {del && <span style={S.delTag}>将删除</span>}
                      {(it.used_count ?? 0) > 0 && <span>用过{it.used_count}次</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {/* 筛选 */}
      <div style={S.filters}>
        <input
          className="input" style={{ maxWidth: 300 }}
          placeholder="搜索标题或标签…"
          value={q} onChange={(e) => setQ(e.target.value)}
        />
        {/* 图库里还没有任何地区时不显示这一项；地区多了排成一排会把筛选栏挤满，改用下拉 */}
        {regions.length > 0 && regions.length <= 8 && (
          <Chips label="区域" all={regions} value={region} onChange={setRegion} />
        )}
        {regions.length > 8 && (
          <select className="select" aria-label="按区域筛选" style={{ maxWidth: 160 }}
            value={region ?? ''} onChange={(e) => setRegion(e.target.value || null)}>
            <option value="">全部区域</option>
            {regions.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        <datalist id="material-regions">
          {regions.map((r) => <option key={r} value={r} />)}
        </datalist>
        <Chips label="季节" all={SEASONS} value={season} onChange={setSeason} />
        <Chips label="主体" all={SUBJECTS} value={subject} onChange={setSubject} />
        <span
          className={`chip ${onlyUnusable ? 'on' : ''}`}
          style={onlyUnusable ? {} : { borderColor: 'var(--danger)', color: 'var(--danger)' }}
          onClick={() => setOnlyUnusable(!onlyUnusable)}
        >
          仅看不可用
        </span>
        <span
          className={`chip ${onlyNotTravel ? 'on' : ''}`}
          style={onlyNotTravel ? {} : { borderColor: 'var(--danger)', color: 'var(--danger)' }}
          onClick={() => setOnlyNotTravel(!onlyNotTravel)}
        >
          仅看无关素材
        </span>
        <span
          className={`chip ${onlyDull ? 'on' : ''}`}
          onClick={() => setOnlyDull(!onlyDull)}
          title="观感 1–2 分：自动配图不会选它们做封面和内页"
        >
          仅看低观感
        </span>
        <span
          className={`chip ${onlyGen ? 'on' : ''}`}
          onClick={() => {setOnlyGen(!onlyGen);setSourceFilter('')}}
          title="AI 生图产出并回流进来的图，可以再当参考图用"
        >
          仅看 AI 生成
        </span>
      </div>

      <div style={{display:'flex',gap:10,alignItems:'center',margin:'12px 0',flexWrap:'wrap'}}><label className="small">图片来源 <select className="select" aria-label="筛选图片来源" value={sourceFilter} onChange={e=>{setSourceFilter(e.target.value);setOnlyGen(false)}}><option value="">全部来源</option>{Object.entries(SOURCES).map(([v,s])=><option key={v} value={v}>{s.label}</option>)}</select></label><span className="small mute">新内容优先匹配自有实拍，再选有授权图片；不足时才生成。来源待登记的图片请先确认来源。</span></div>
      <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:14,flexWrap:'wrap'}}><label className="small">本批上传来源 <select className="select" aria-label="本批上传来源" value={uploadSource} onChange={e=>setUploadSource(e.target.value)}>{Object.entries(SOURCES).map(([v,s])=><option key={v} value={v}>{s.label}</option>)}</select></label><button className="btn btn-sm" disabled={batchBusy} onClick={async()=>{setBatchBusy(true);try{const r=await fetch('/api/materials/batch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'confirm_licensed_history'})});const j=await r.json();if(!r.ok)throw new Error(j.error);setMsg({kind:'ok',text:`已登记 ${j.updated} 张历史授权图片，AI素材保持原来源。${j.failed?`另有 ${j.failed} 张未成功，请重试。`:''}`});await load()}catch(e){setMsg({kind:'err',text:e instanceof Error?e.message:'登记失败'})}finally{setBatchBusy(false)}}}>登记历史非AI图片为已授权</button><span className="small mute">仅登记待确认与外部来源图片，不改AI图、自有实拍和既有授权记录。</span></div>
      {/* 网格 */}
      {loading ? (
        <div className="empty"><span className="spin" /> 载入中…</div>
      ) : items.length === 0 ? (
        <div className="card empty">
          <div className="big">▢</div>
          还没有素材。点右上角上传 —— 图片直传，PDF 会自动拆成一页一张图。
        </div>
      ) : (
        <div style={S.grid}>
          {items.map((m) => (
            <div key={m.id} className="card"
              style={{ ...S.item, ...(batch && picked.has(m.id) ? S.itemPicked : {}) }}
              onClick={() => {
                if (!batch) { setSel(m); return }
                const n = new Set(picked)
                if (n.has(m.id)) n.delete(m.id); else n.add(m.id)
                setPicked(n)
              }}>
              {batch && (
                <span style={{ ...S.pickMark, ...(picked.has(m.id) ? S.pickMarkOn : {}) }}>
                  {picked.has(m.id) ? '✓' : ''}
                </span>
              )}
              <div style={{ ...S.thumb, ...(m.usable ? {} : S.thumbBlocked) }}>
                {m.url
                  ? m.kind === 'video' ? <video src={m.url} muted playsInline preload="metadata" style={S.img} /> : <img src={m.url} alt={m.title} style={S.img} loading="lazy" decoding="async" />
                  : <div style={S.noimg}>无预览</div>}
                {m.used_count > 0 && <span style={S.used}>用过 {m.used_count} 次</span>}
                {m.ai_status !== 'done' && AI_STATUS[m.ai_status]?.label && (
                  <span className={`tag ${AI_STATUS[m.ai_status].cls}`} style={S.aiBadge}>
                    {m.ai_status === 'running' && <span className="spin" style={{ width: 9, height: 9 }} />}
                    {AI_STATUS[m.ai_status].label}
                  </span>
                )}
                {m.source !== 'generated' && <span className={`tag ${SOURCES[m.source]?.cls||'tag-mute'}`} style={S.aiBadge}>{SOURCES[m.source]?.label||'来源待登记'}</span>}
                {m.source === 'generated' && (
                  <span className="tag" style={{ ...S.aiBadge, background: 'var(--accent)' }}>AI 生成</span>
                )}
                {m.ai_is_travel_asset !== false && (m.ai_appeal ?? 3) <= 2 && (
                  <span className="tag" style={{ ...S.aiBadge, background: 'var(--warn, #8a6d1f)' }}>
                    观感 {m.ai_appeal} 分
                  </span>
                )}
                {m.ai_is_travel_asset === false && (
                  <span className="tag tag-danger" style={S.aiBadge}>无关素材</span>
                )}
              </div>
              <div style={S.meta}>
                <div style={S.title}>{m.title}</div>
                <div className="small mute" style={S.metaLine}>
                  {[m.region, m.season].filter(Boolean).join(' · ') || '未标注'}
                  {m.width && <span> · {m.width}×{m.height}</span>}
                </div>
                {m.ai_status === 'done' && (
                  <div style={S.aiLine}>
                    {m.ai_orientation && <span className="tag tag-mute">{m.ai_orientation}</span>}
                    {m.ai_clear_zones?.length ? (
                      <span className="tag tag-accent" title="可压字的留白方位">
                        留白 {m.ai_clear_zones.join('')}
                      </span>
                    ) : null}
                    {m.ai_quality != null && (
                      <span className="tag tag-mute" title="质量评分">★{m.ai_quality}</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,marginTop:20}}><span className="small mute">每页 {PAGE_SIZE} 张 · 第 {page+1} / {Math.max(1,Math.ceil(total/PAGE_SIZE))} 页</span><div style={{display:'flex',gap:8}}><button className="btn btn-sm" disabled={loading||page===0} onClick={()=>{setPage(p=>p-1);setPicked(new Set())}}>上一页素材</button><button className="btn btn-sm" disabled={loading||(page+1)*PAGE_SIZE>=total} onClick={()=>{setPage(p=>p+1);setPicked(new Set())}}>下一页素材</button></div></div>

      {sel && <Detail m={sel} onClose={() => setSel(null)} onZoom={(u) => setZoom(u)}
        onSaved={() => { setSel(null); void load() }} />}

      {zoom && (
        <div style={S.zoomBg} onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="" style={S.zoomImg} onClick={(e) => e.stopPropagation()} />
          <button className="btn btn-sm" style={S.zoomClose} onClick={() => setZoom(null)}>关闭</button>
        </div>
      )}
    </>
  )
}

/* ---------- 筛选片组 ---------- */
function Chips({ label, all, value, onChange }: {
  label: string; all: string[]; value: string | null; onChange: (v: string | null) => void
}) {
  return (
    <div style={S.chipGroup}>
      <span className="small mute" style={{ marginRight: 2 }}>{label}</span>
      {all.map((x) => (
        <span key={x} className={`chip ${value === x ? 'on' : ''}`}
              onClick={() => onChange(value === x ? null : x)}>{x}</span>
      ))}
    </div>
  )
}

/* ---------- 详情抽屉 ---------- */
function Detail({ m: initial, onClose, onZoom, onSaved }: { m: Material; onClose: () => void; onZoom: (url: string) => void; onSaved: () => void }) {
  const [m,setM]=useState(initial)
  const [detailReady,setDetailReady]=useState(false)
  const [f, setF] = useState({
    title: m.title,
    region: m.region ?? '',
    season: m.season ?? '',
    subject: m.subject ?? [],
    tags: (m.tags ?? []).join(' '),
    license_note: initial.license_note || '',
    source: m.source,
    portrait_consent: m.portrait_consent,
  })
  const [busy, setBusy] = useState(false)
  const [retagging, setRetagging] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // 不用列表快照里的链接（可能已过期），打开时现取一个新鲜的
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void fetch(`/api/materials/${m.id}`)
      .then((r) => r.json())
      .then((j) => { if (!alive)return;if(j.url)setUrl(j.url);if(j.material){setM(j.material);setDetailReady(true);setF(v=>({...v,license_note:j.material.license_note||''}))} })
      .catch(() => {if(alive)setErr('素材详情加载失败，请关闭后重试')})
    return () => { alive = false }
  }, [m.id])

  async function retag() {
    setRetagging(true); setErr(null)
    try {
      const r = await fetch(`/api/materials/${m.id}/tag`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '分析失败'); setRetagging(false)
    }
  }

  /**
   * 人工改观感分。AI 判难看、人觉得能用（或反过来）时用它，
   * 同样要锁 —— 不锁的话下次重新分析又被 AI 改回去。
   */
  async function setAppeal(v: number) {
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/materials/${m.id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ai_appeal: v,
          ai_appeal_note: '人工判定',
          human_locked: ['ai_appeal'],
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? '保存失败')
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  /**
   * 人工放行 AI 的「无关素材」判定。
   * 一并登记 human_locked —— 不锁的话下次重新分析又会被翻回去，
   * 那这个按钮就等于白点。
   */
  async function release() {
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/materials/${m.id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ai_is_travel_asset: true,
          ai_reject_reason: null,
          human_locked: ['ai_is_travel_asset'],
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '放行失败'); setBusy(false)
    }
  }

  async function save() {
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/materials/${m.id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: f.title,
          region: f.region.trim() || null,
          season: f.season || null,
          subject: f.subject,
          tags: f.tags.split(/[\s,，]+/).filter(Boolean),
          license_note: f.license_note || null,
          source: f.source,
          portrait_consent: f.portrait_consent,
          // 人工改过的字段登记为锁定，重新分析时不被机器覆盖
          human_locked: ['title', 'region', 'season', 'subject', 'tags'],
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存失败'); setBusy(false)
    }
  }

  async function remove() {
    if (!confirm('确认删除？对象和记录都会清除。')) return
    setBusy(true); setErr(null)
    const r = await fetch(`/api/materials/${m.id}`, { method: 'DELETE' })
    const j = await r.json()
    if (!r.ok) { setErr(j.error); setBusy(false); return }
    onSaved()
  }

  return (
    <div style={S.overlay} onClick={onClose}>
      <div style={S.drawer} onClick={(e) => e.stopPropagation()}>
        <div style={S.drawerHead}>
          <b>素材详情</b>
          <button className="btn btn-sm" onClick={onClose}>关闭</button>
        </div>

        <div style={S.preview}>
          {url
            ? m.kind === 'video' ? <video src={url} controls playsInline style={S.previewImg} /> : <img src={url} alt="" style={{ ...S.previewImg, cursor: 'zoom-in' }}
                title="点击看大图" onClick={() => onZoom(url)}
                onError={() => {
                  // 极端情况下这条也过期了，再取一次
                  void fetch(`/api/materials/${m.id}`).then((r) => r.json())
                    .then((j) => j.url && setUrl(j.url)).catch(() => {})
                }} />
            : <div style={S.noimg}><span className="spin" style={{ marginRight: 6 }} />图片载入中…</div>}
        </div>

        <div style={S.form}>
          {err && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{err}</div>}

          {/* ---------- AI 分析结果 ---------- */}
          {m.kind === 'image' ? <div style={S.aiPanel}>
            <div style={S.aiHead}>
              <b style={{ fontSize: 13 }}>AI 分析</b>
              {m.ai_status === 'done' && m.ai_quality != null && (
                <span className="tag tag-mute">质量 ★{m.ai_quality}</span>
              )}
              <button className="btn btn-sm" style={{ marginLeft: 'auto' }}
                      onClick={retag} disabled={busy || retagging}>
                {retagging ? <><span className="spin" /> 分析中</> : '重新分析'}
              </button>
            </div>

            {m.ai_status === 'pending' && <div className="small mute">尚未分析</div>}
            {m.ai_status === 'running' && <div className="small mute"><span className="spin" /> 分析中…</div>}
            {m.ai_status === 'failed' && (
              <div className="small" style={{ color: 'var(--warn)' }}>分析失败：{m.ai_error}</div>
            )}

            {m.source === 'generated' && (
              <div style={{ fontSize: 11.5, lineHeight: 1.7, marginBottom: 10, padding: '8px 11px',
                            borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)' }}>
                <b>AI 生成</b>{m.gen_meta?.model ? ` · ${m.gen_meta.model}` : ''}
                {m.gen_meta?.ref_ids?.length ? ` · 参考了 ${m.gen_meta.ref_ids.length} 张实拍图` : ''}
                {m.gen_meta?.content_id && (
                  <> · <a href={`/content/${m.gen_meta.content_id}`} style={{ color: 'var(--accent)' }}>打开来源内容</a></>
                )}
                {m.gen_meta?.prompt && (
                  <div className="mute" style={{ marginTop: 3, fontSize: 11 }}>提示词：{m.gen_meta.prompt.slice(0, 120)}…</div>
                )}
              </div>
            )}

            {m.ai_status === 'done' && (
              <>
                {m.ai_is_travel_asset === false && (
                  <div className="alert alert-danger" style={{ marginBottom: 10, fontSize: 12.5 }}>
                    <b>判定为无关素材</b>{m.ai_reject_reason ? `：${m.ai_reject_reason}` : ''}
                    <div style={{ marginTop: 4 }}>这类素材不会被自动配图选中。</div>
                    <button className="btn btn-sm" style={{ marginTop: 8 }}
                      disabled={busy}
                      onClick={() => void release()}>
                      {busy ? '处理中…' : '误判，放行这张'}
                    </button>
                  </div>
                )}

                <div style={{
                  marginBottom: 10, padding: '9px 11px', borderRadius: 8,
                  border: '1px solid var(--line)', background: 'var(--bg)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <b style={{ fontSize: 12.5 }}>宣传观感</b>
                    <span style={{ fontSize: 13 }}>{m.ai_appeal ?? '未评'} / 5</span>
                    {(m.ai_appeal ?? 3) <= 2 && (
                      <span className="tag tag-danger" style={{ fontSize: 10.5 }}>不会被自动配图选中</span>
                    )}
                    <div style={{ flex: 1 }} />
                    {[1, 2, 3, 4, 5].map((v) => (
                      <button key={v} className="btn btn-sm btn-ghost"
                        style={{ padding: '2px 8px', minWidth: 0,
                                 ...(m.ai_appeal === v ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}) }}
                        disabled={busy} onClick={() => void setAppeal(v)}>{v}</button>
                    ))}
                  </div>
                  <div className="mute" style={{ fontSize: 11, marginTop: 5, lineHeight: 1.6 }}>
                    {m.ai_appeal_note || '客户看到会不会想去 —— 和「技术质量」是两回事'}
                    <br />封面要 4 分起，内页 3 分起。改完会锁定，重新分析不会被覆盖。
                  </div>
                </div>

                <div style={S.aiGrid}>
                  <Row k="版面方向" v={m.ai_orientation} />
                  <Row k="主体位置" v={m.ai_subject_pos} />
                  <Row k="可压字留白" v={m.ai_clear_zones?.length ? m.ai_clear_zones.join(' / ') : '无'}
                       hint="自动配图据此匹配版式" />
                  <Row k="适合叠字" v={m.ai_text_safe == null ? null : m.ai_text_safe ? '是' : '否'} />
                  <Row k="明暗分布" v={m.ai_luminance && Object.keys(m.ai_luminance).length
                        ? Object.entries(m.ai_luminance).map(([k2, v2]) => `${k2}${v2}`).join(' ') : null}
                       hint="决定压白字还是黑字" />
                  <Row k="画面繁简" v={m.ai_busyness ? '▮'.repeat(m.ai_busyness) : null} />
                  <Row k="场景" v={m.ai_scene} />
                  <Row k="地标" v={m.ai_landmark} />
                  <Row k="时段 / 天气" v={[m.ai_time_of_day, m.ai_weather].filter(Boolean).join(' · ') || null} />
                  <Row k="情绪" v={m.ai_mood?.join(' ') || null} />
                </div>

                {m.ai_dominant_colors?.length ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <span className="small mute">主色</span>
                    {m.ai_dominant_colors.slice(0, 5).map((c, i) => (
                      <span key={i} title={c} style={{ ...S.swatch, background: c }} />
                    ))}
                  </div>
                ) : null}

                {(m.ai_has_face || m.ai_has_plate || m.ai_has_thirdparty_logo) && (
                  <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {m.ai_has_face && (
                      <span className="tag tag-warn">
                        含人脸{m.ai_face_count ? ` ${m.ai_face_count} 人` : ''}
                        {m.portrait_consent ? ' · 已授权' : ' · 需肖像授权'}
                      </span>
                    )}
                    {m.ai_has_plate && <span className="tag tag-warn">可见车牌</span>}
                    {m.ai_has_thirdparty_logo && <span className="tag tag-warn">他人商标</span>}
                  </div>
                )}

                {m.ai_keywords?.length ? (
                  <div style={{ marginTop: 10 }}>
                    <div className="small mute" style={{ marginBottom: 4 }}>AI 关键词</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {m.ai_keywords.map((k) => <span key={k} className="tag tag-mute">{k}</span>)}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div> : <div style={S.aiPanel}>
            <b style={{ fontSize: 13 }}>视频素材</b>
            <div className="small mute" style={{ marginTop: 6 }}>视频不进入图片打标队列；剪辑时会直接读取时长和画面。</div>
          </div>}

          {!m.usable && (
            <div className="alert alert-warn" style={{ marginBottom: 14 }}>
              这张已标记为<b>不可用</b>，不会进入自动选材。
              {m.ai_reject_reason ? `AI 判定：${m.ai_reject_reason}` : ''}
            </div>
          )}

          <div style={{ marginBottom: 12 }}>
            <label className="label">标题</label>
            <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>

          <div style={{ marginBottom: 12 }}>
            {(m as { uploader?: { name?: string; email?: string } }).uploader && (
              <div className="mute" style={{ fontSize: 11, marginBottom: 10 }}>
                由 {(m as { uploader?: { name?: string; email?: string } }).uploader!.name
                  || (m as { uploader?: { email?: string } }).uploader!.email?.split('@')[0]} 上传
                · 全品牌共用，选中/引用次数全团队累计
              </div>
            )}
          </div>

          <div style={S.row2}>
            <div>
              <label className="label">区域</label>
              {/* 建议项复用列表页的 datalist：优先选已有写法，同一个地方才不会存出两个名字 */}
              <input className="input" list="material-regions" maxLength={REGION_MAX}
                placeholder="国家、地区或城市，可留空"
                value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} />
            </div>
            <div>
              <label className="label">季节</label>
              <select className="select" value={f.season} onChange={(e) => setF({ ...f, season: e.target.value })}>
                <option value="">未标注</option>
                {SEASONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 12 }}>
            <label className="label">主体（可多选）</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {SUBJECTS.map((s) => (
                <span key={s} className={`chip ${f.subject.includes(s) ? 'on' : ''}`}
                      onClick={() => setF({
                        ...f,
                        subject: f.subject.includes(s) ? f.subject.filter((x) => x !== s) : [...f.subject, s],
                      })}>{s}</span>
              ))}
            </div>
          </div>

          <div style={{ marginBottom: 12 }}>
            <label className="label">标签（空格分隔）</label>
            <input className="input" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })}
                   placeholder="企鹅散步 旭山动物园 竖版" />
          </div>

          <div style={{ marginBottom: 12 }}>
            <label className="label">授权备注</label>
            <input className="input" value={f.license_note}
                   onChange={(e) => setF({ ...f, license_note: e.target.value })}
                   placeholder="如：XX公司 2026-08-01 邮件授权，限官方宣传用途" />
          </div>

          <div style={{ marginBottom: 12 }}>
            <label className="label">素材来源（登记后才能进入发布）</label>
            <select className="select" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as Material['source'] })}>
              {Object.entries(SOURCES).filter(([key]) => key !== 'generated'||m.source==='generated').map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
            </select>
          </div>

          <label style={S.check}>
            <input type="checkbox" checked={f.portrait_consent}
                   onChange={(e) => setF({ ...f, portrait_consent: e.target.checked })} />
            <span>含人像且已取得肖像授权</span>
          </label>

          <div style={S.info}>
            <span>{m.width}×{m.height}</span>
            <span>{m.size_bytes ? (m.size_bytes / 1024 / 1024).toFixed(1) + ' MB' : '-'}</span>
            <span>使用 {m.used_count} 次</span>
            <span>{new Date(m.created_at).toLocaleDateString('zh-CN')}</span>
          </div>

          <div style={S.actions}>
            <button className="btn btn-danger btn-sm" onClick={remove} disabled={busy}>删除</button>
            <button className="btn btn-primary" onClick={save} disabled={busy||!detailReady} style={{ marginLeft: 'auto' }}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Row({ k, v, hint }: { k: string; v?: string | null; hint?: string }) {
  return (
    <>
      <div className="small mute" title={hint}>{k}{hint && ' ⓘ'}</div>
      <div style={{ fontSize: 12.5 }}>{v || <span className="mute">—</span>}</div>
    </>
  )
}

/* ---------- 工具 ---------- */
function readSize(f: File): Promise<{ width?: number; height?: number; duration_ms?: number }> {
  return new Promise((res) => {
    if (f.type.startsWith('video/')) {
      const video = document.createElement('video')
      const url = URL.createObjectURL(f)
      video.preload = 'metadata'
      video.onloadedmetadata = () => { res({ width: video.videoWidth, height: video.videoHeight, duration_ms: Math.round(video.duration * 1000) }); URL.revokeObjectURL(url) }
      video.onerror = () => { res({}); URL.revokeObjectURL(url) }
      video.src = url
      return
    }
    const img = new Image()
    const url = URL.createObjectURL(f)
    img.onload = () => { res({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url) }
    img.onerror = () => { res({}); URL.revokeObjectURL(url) }
    img.src = url
  })
}

async function sha256(f: File): Promise<string | undefined> {
  // crypto.subtle 仅在安全上下文（HTTPS）可用。
  // 非安全上下文下跳过哈希，代价是失去去重，但不阻断上传。
  if (!globalThis.crypto?.subtle) return undefined
  const buf = await f.arrayBuffer()
  const d = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

const S: Record<string, React.CSSProperties> = {
  simPanel: {
    border: '1.5px solid var(--accent)', borderRadius: 9, padding: 14,
    marginBottom: 14, background: 'var(--panel)',
  },
  simGroup: {
    display: 'flex', gap: 8, flexWrap: 'wrap', padding: '10px 0',
    borderTop: '1px solid var(--line)',
  },
  simCard: {
    width: 128, borderRadius: 7, overflow: 'hidden', cursor: 'pointer',
    border: '2px solid var(--line)', background: 'var(--bg)',
  },
  simCardDel: { borderColor: '#b4442e', opacity: 0.85 },
  simImg: { width: '100%', height: 96, objectFit: 'cover', display: 'block' },
  simMeta: {
    padding: '4px 6px', fontSize: 10, color: 'var(--mute)',
    display: 'flex', flexWrap: 'wrap', gap: 4,
  },
  keepTag: { color: 'var(--accent)', fontWeight: 700 },
  delTag: { color: '#b4442e', fontWeight: 700 },
  zoomBg: {
    position: 'fixed', inset: 0, background: 'rgba(8,14,14,.93)', zIndex: 70,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  zoomImg: { maxWidth: '94vw', maxHeight: '92vh', objectFit: 'contain', borderRadius: 6 },
  zoomClose: { position: 'absolute', top: 14, right: 16 },
  batchBar: {
    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
    padding: '10px 14px', marginBottom: 14, borderRadius: 9,
    border: '1.5px solid var(--accent)', background: 'var(--panel)',
    position: 'sticky', top: 60, zIndex: 5,
  },
  itemPicked: { outline: '3px solid var(--accent)', outlineOffset: -3 },
  pickMark: {
    position: 'absolute', top: 8, right: 8, zIndex: 2,
    width: 22, height: 22, borderRadius: '50%',
    border: '2px solid #fff', background: 'rgba(0,0,0,.35)',
    color: '#fff', fontSize: 12, fontWeight: 700,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 1px 4px rgba(0,0,0,.4)',
  },
  pickMarkOn: { background: 'var(--accent)', borderColor: 'var(--accent)' },
  filters: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 16 },
  chipGroup: { display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 12 },
  item: { overflow: 'hidden', cursor: 'pointer' , position: 'relative' },
  thumb: { aspectRatio: '3/4', position: 'relative', background: 'var(--line-2)', overflow: 'hidden' },
  thumbBlocked: { outline: '2px solid var(--danger)', outlineOffset: -2 },
  img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  noimg: { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--mute)', fontSize: 12 },
  badge: { position: 'absolute', top: 6, left: 6 },
  used: { position: 'absolute', bottom: 6, left: 6, background: 'rgba(0,0,0,.62)', color: '#fff', fontSize: 10.5, padding: '1px 6px', borderRadius: 3 },
  meta: { padding: '8px 10px' },
  title: { fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  metaLine: { marginTop: 2 },
  overlay: { position: 'fixed', inset: 0, background: 'rgba(10,18,25,.5)', zIndex: 50, display: 'flex', justifyContent: 'flex-end' },
  drawer: { width: 'min(440px, 100%)', background: 'var(--panel)', borderLeft: '1px solid var(--line)', display: 'flex', flexDirection: 'column', overflowY: 'auto' },
  drawerHead: { padding: '14px 18px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, background: 'var(--panel)', zIndex: 1 },
  // minHeight 必须有：图没加载出来时容器会塌成零高度，
  // 看起来像「根本没有图片区」，比图裂开更让人困惑（真实反馈）
  preview: { background: 'var(--line-2)', minHeight: 180, maxHeight: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  previewImg: { maxWidth: '100%', maxHeight: 300, objectFit: 'contain' },
  form: { padding: 18 },
  row2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 },
  check: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 14, cursor: 'pointer' },
  info: { display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--mute)', paddingTop: 12, borderTop: '1px solid var(--line)' },
  actions: { display: 'flex', gap: 8, marginTop: 16, alignItems: 'center' },
  aiPanel: { background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 8, padding: '12px 14px', marginBottom: 16 },
  aiHead: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 },
  aiGrid: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '5px 12px', alignItems: 'baseline' },
  swatch: { width: 18, height: 18, borderRadius: 4, border: '1px solid var(--line)', display: 'inline-block' },
  aiBadge: { position: 'absolute', top: 6, right: 6 },
  aiLine: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 },
}
