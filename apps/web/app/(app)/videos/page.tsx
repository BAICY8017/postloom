'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

const ElahTimeline = dynamic(() => import('./elah-timeline'), { ssr: false, loading: () => <div style={S.editorLoading}>正在载入视频编辑器…</div> })

interface Segment { media_index: number; seconds: number; title: string; subtitle: string; body: string }
interface Asset { key: string; name: string; type: string; size: number; url?: string | null; material_id?: string }
interface Project {
  id: string; title: string; brief: string; language: string; duration_seconds: number; source_assets: Asset[]
  plan: Segment[]; status: string; error_msg?: string | null; output_url?: string | null; cover_url?: string | null
  music?: { title: string; url: string | null; credit: string } | null; music_asset_id?: string | null
  content_id?: string | null; output_format: 'vertical' | 'landscape'; cover_segment: number; music_mood: string; music_reason: string
}
interface Account { id: string; name: string; spec_id: string; language: string }
interface Spec { id: string; platform: string }
interface LibraryAsset { id: string; title: string; kind: 'image' | 'video'; url: string | null; width?: number; height?: number; duration_ms?: number }

const VIDEO_STATUS: Record<string, string> = { draft: '待生成分镜', planned: '待合成', rendering: '合成中', done: '成片完成', failed: '合成失败' }
const FORMAT = {
  vertical: { label: '竖版短视频', size: '1080 × 1920', platforms: 'TikTok · Instagram Reels · YouTube Shorts', ratio: '9 / 16' },
  landscape: { label: 'YouTube 横版', size: '1920 × 1080', platforms: 'YouTube 常规视频', ratio: '16 / 9' },
} as const

export default function VideosPage() {
  const router = useRouter(); const params = useSearchParams()
  const [projects, setProjects] = useState<Project[]>([]); const [project, setProject] = useState<Project | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([]); const [specs, setSpecs] = useState<Spec[]>([])
  const [languages, setLanguages] = useState<{ code: string; label: string }[]>([])
  const [title, setTitle] = useState(''); const [brief, setBrief] = useState(''); const [language, setLanguage] = useState('en'); const [duration, setDuration] = useState(30)
  const [format, setFormat] = useState<'vertical' | 'landscape'>('vertical'); const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(''); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [planDirty, setPlanDirty] = useState(false)
  const [showLibrary, setShowLibrary] = useState(false)

  const load = useCallback(async (id?: string | null) => {
    const response = await fetch(`/api/videos${id ? `?id=${encodeURIComponent(id)}` : ''}`); const body = await response.json()
    if (!response.ok) { setMsg({ ok: false, text: body.error ?? '载入失败' }); return }
    setAccounts(body.accounts ?? []); setSpecs(body.specs ?? []); setLanguages(body.languages ?? [])
    if (id) {
      const next = body.projects?.[0] as Project | undefined
      if (next) {
        next.plan = (next.plan ?? []).map((segment) => ({ ...segment, body: segment.body || segment.subtitle || '' }))
        setProject(next); setTitle(next.title); setBrief(next.brief); setLanguage(next.language); setDuration(next.duration_seconds); setFormat(next.output_format ?? 'vertical'); setPlanDirty(false)
      }
    } else setProjects(body.projects ?? [])
  }, [])
  useEffect(() => {
    if (!params.get('id')) { router.replace('/content'); return }
    void load(params.get('id'))
  }, [load, params, router])
  useEffect(() => { if (project?.content_id) router.replace(`/content/${project.content_id}`) }, [project?.content_id, router])

  async function action(actionName: string, extra: Record<string, unknown> = {}) {
    if (!project) return null
    setBusy(actionName); setMsg(null)
    const response = await fetch('/api/videos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: actionName, id: project.id, ...extra }) })
    const body = await response.json().catch(() => ({})); setBusy('')
    if (!response.ok) { setMsg({ ok: false, text: body.error ?? '操作失败' }); return null }
    await load(project.id); return body
  }

  async function create() {
    setBusy('create')
    const response = await fetch('/api/videos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', title, brief, language, duration, format }) })
    const body = await response.json(); setBusy('')
    if (!response.ok) return setMsg({ ok: false, text: body.error ?? '新建失败' })
    router.push(`/videos?id=${body.id}`)
  }

  async function upload(files: FileList | null) {
    if (!project || !files?.length) return
    setBusy('upload'); setMsg(null)
    try {
      const selected = [...files]
      const response = await fetch('/api/videos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'prepare_upload', id: project.id, files: selected.map((file) => ({ name: file.name, type: file.type, size: file.size })) }) })
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? '准备上传失败')
      await Promise.all(body.uploads.map(async (upload: Asset & { uploadUrl: string }, index: number) => {
        const result = await fetch(upload.uploadUrl, { method: 'PUT', headers: { 'Content-Type': selected[index].type }, body: selected[index] })
        if (!result.ok) throw new Error(`${selected[index].name} 上传失败`)
      }))
      const assets = body.uploads.map(({ uploadUrl: _url, ...asset }: Asset & { uploadUrl: string }) => asset)
      const attached = await fetch('/api/videos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'attach', id: project.id, assets }) })
      if (!attached.ok) throw new Error((await attached.json()).error ?? '保存素材失败')
      await load(project.id); setMsg({ ok: true, text: `已加入 ${assets.length} 个素材` })
    } catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '上传失败' }) } finally { setBusy('') }
  }

  const platformBySpec = useMemo(() => new Map(specs.map((spec) => [spec.id, spec.platform])), [specs])
  const targets = accounts.filter((account) => account.language === project?.language && (format === 'landscape' ? platformBySpec.get(account.spec_id) === 'youtube' : ['instagram', 'tiktok', 'youtube'].includes(platformBySpec.get(account.spec_id) ?? '')))
  const planSeconds = project?.plan.reduce((sum, segment) => sum + segment.seconds, 0) ?? 0

  function updatePlan(next: Segment[]) { setProject((current) => current ? { ...current, plan: next } : current); setPlanDirty(true) }
  function editSegment(index: number, patch: Partial<Segment>) { if (project) updatePlan(project.plan.map((segment, i) => i === index ? { ...segment, ...patch } : segment)) }

  if (!project) return <div style={{ maxWidth: 1180 }}>
    <div style={S.head}><div><h1 style={S.h1}>视频内容</h1><p className="mute">真实素材、AI 分镜、字幕排版、封面和多平台成片都在这里完成。</p></div><button className="btn btn-primary" onClick={() => { setProject(emptyProject()); setTitle(''); setBrief(''); setFormat('vertical') }}>新建视频</button></div>
    <div style={S.cards}>{projects.map((item) => <button key={item.id} style={S.card} onClick={() => router.push(`/videos?id=${item.id}`)}>{item.cover_url ? <img src={item.cover_url} alt="" style={{ ...S.cover, aspectRatio: item.output_format === 'landscape' ? '16/9' : '9/16' }} /> : <span style={{ ...S.placeholder, aspectRatio: item.output_format === 'landscape' ? '16/9' : '9/16' }}>视频</span>}<b>{item.title}</b><small className="mute">{FORMAT[item.output_format ?? 'vertical'].label} · {item.duration_seconds} 秒 · {VIDEO_STATUS[item.status] ?? '处理中'}</small></button>)}{!projects.length && <div style={S.empty}>还没有视频项目，点右上角开始。</div>}</div>
  </div>

  if (!project.id) return <div style={{ maxWidth: 900 }}><h1 style={S.h1}>新建视频</h1><FormatPicker value={format} onChange={setFormat} /><EditorFields {...{ title, setTitle, brief, setBrief, language, setLanguage, duration, setDuration, languages }} /><div style={S.actions}><button className="btn" onClick={() => { setProject(null); void load() }}>取消</button><button className="btn btn-primary" disabled={!title.trim() || !brief.trim() || busy === 'create'} onClick={create}>建立项目</button></div></div>

  return <div style={{ maxWidth: 1220 }}>
    <div style={S.head}><div><h1 style={S.h1}>{project.title}</h1><p className="mute">内容要求 → 选素材 → 编辑画面与字幕 → 选封面 → 生成并发布</p></div><button className="btn" onClick={() => router.push('/videos')}>返回列表</button></div>
    {msg && <div className={msg.ok ? 'alert alert-ok' : 'alert alert-warn'} style={{ marginBottom: 12 }}>{msg.text}</div>}

    <section style={S.section}><div style={S.sectionTitle}><span style={S.step}>1</span><b>成片用途与内容</b></div><FormatPicker value={format} onChange={(next) => { setFormat(next); setPlanDirty(!!project.plan.length) }} /><EditorFields {...{ title, setTitle, brief, setBrief, language, setLanguage, duration, setDuration, languages }} /></section>

    <section style={S.section}><div style={S.sectionTitle}><span style={S.step}>2</span><b>公司素材</b></div><p className="mute" style={S.help}>优先从图库选择已经登记来源的素材，也可以临时上传。最多 12 个，AI 会按文件名和宣传要求安排镜头。</p><div style={S.toolbar}><button className="btn btn-primary" onClick={() => setShowLibrary(true)}>从素材库选择</button><label className="btn">临时上传<input hidden multiple type="file" accept="video/mp4,video/quicktime,image/jpeg,image/png,image/webp" onChange={(event) => void upload(event.target.files)} /></label></div><div style={S.assetGrid}>{project.source_assets.map((asset, index) => <div key={asset.key} style={S.assetCard}>{asset.url ? asset.type.startsWith('video/') ? <video src={asset.url} muted playsInline preload="metadata" style={S.assetThumb} /> : <img src={asset.url} alt="" style={S.assetThumb} /> : <div style={S.assetThumb} />}<span>{index + 1}. {asset.name}</span></div>)}</div><button className="btn btn-primary" disabled={!project.source_assets.length || !brief.trim() || !!busy} onClick={() => void action('plan', { title, brief, language, duration, format })}>{busy === 'plan' ? '正在生成分镜并选择配乐…' : project.plan.length ? '重新生成分镜' : '生成分镜与字幕'}</button></section>

    {!!project.plan.length && <section style={S.section}><div style={S.sectionTitle}><span style={S.step}>3</span><b>编辑视频与字幕</b></div><p className="mute" style={S.help}>时间线用于调整顺序和镜头时长；下方分别控制主标题、副标题和正文字幕。最终由服务器统一压制，预览与发布不会依赖当前电脑性能。</p><ElahTimeline assets={project.source_assets} plan={project.plan} format={format} onChange={updatePlan} /><div style={S.plan}>{project.plan.map((segment, index) => <div key={index} style={S.segment}><div style={S.segmentNumber}>{String(index + 1).padStart(2, '0')}</div><div style={S.segmentFields}><div style={S.segmentMeta}><label>画面 <select className="input" style={S.smallInput} value={segment.media_index} onChange={(event) => editSegment(index, { media_index: Number(event.target.value) })}>{project.source_assets.map((asset, assetIndex) => <option key={asset.key} value={assetIndex}>{assetIndex + 1}. {asset.name}</option>)}</select></label><label>时长 <input className="input" style={S.secondsInput} type="number" min={3} max={8} value={segment.seconds} onChange={(event) => editSegment(index, { seconds: Number(event.target.value) })} /> 秒</label></div><label><span style={{ ...S.textLabel, fontWeight: 800 }}>主标题 · 大号粗体</span><input className="input" value={segment.title} onChange={(event) => editSegment(index, { title: event.target.value })} /></label><label><span style={{ ...S.textLabel, color: '#a88455' }}>副标题 · 品牌强调色</span><input className="input" value={segment.subtitle} onChange={(event) => editSegment(index, { subtitle: event.target.value })} /></label><label><span style={S.textLabel}>正文字幕 · 底部易读色块</span><textarea className="input" rows={2} value={segment.body} onChange={(event) => editSegment(index, { body: event.target.value })} /></label></div></div>)}</div><div className={planSeconds === project.duration_seconds ? 'alert alert-ok' : 'alert alert-warn'}>当前总时长 {planSeconds} 秒，目标 {project.duration_seconds} 秒</div></section>}

    {!!project.plan.length && <section style={S.section}><div style={S.sectionTitle}><span style={S.step}>4</span><b>封面与背景音乐</b></div><div style={S.optionsGrid}><label><span style={S.textLabel}>封面画面</span><select className="input" value={project.cover_segment ?? 0} onChange={(event) => { setProject({ ...project, cover_segment: Number(event.target.value) }); setPlanDirty(true) }}>{project.plan.map((segment, index) => <option key={index} value={index}>镜头 {index + 1} · {segment.title}</option>)}</select></label></div><div style={S.musicTip}><b>{project.music ? `当前配乐：${project.music.title}` : project.music_asset_id ? '当前配乐不可用，请换一首' : '制作时自动从音乐库随机选择配乐'}</b><p>选好后固定，重新生成或合成都沿用。换曲后需重新合成；曲库为空时生成静音视频。</p>{project.music?.url && <audio controls preload="none" src={project.music.url} />}{project.music?.credit && <p>发布正文会自动保留音乐署名。</p>}<button className="btn" disabled={!!busy || project.status === 'rendering' || planDirty} onClick={async () => { if (await action('shuffle_music')) setMsg({ ok: true, text: '已换好音乐并固定，请重新合成视频。' }) }}>{busy === 'shuffle_music' ? '正在换曲…' : '换一首'}</button>{planDirty && <p>请先保存全部编辑，再换音乐。</p>}</div><div style={S.actions}><button className="btn" disabled={!planDirty || !!busy || planSeconds !== project.duration_seconds} onClick={() => void action('save_plan', { plan: project.plan, format, cover_segment: project.cover_segment, music_mood: project.music_mood })}>{busy === 'save_plan' ? '正在保存…' : '保存全部编辑'}</button><button className="btn btn-primary" disabled={!!busy || planDirty || planSeconds !== project.duration_seconds} onClick={() => void action('render')}>{busy === 'render' ? '正在剪辑并压制字幕…' : `生成${FORMAT[format].label}`}</button></div></section>}

    {(project.output_url || project.status === 'rendering' || project.error_msg) && <section style={S.section}><div style={S.sectionTitle}><span style={S.step}>5</span><b>审核成片</b></div>{project.output_url && <div style={S.review}><video controls playsInline src={project.output_url} style={{ ...S.video, aspectRatio: FORMAT[format].ratio }} />{project.cover_url && <div><span style={S.textLabel}>平台封面</span><img src={project.cover_url} alt="封面" style={{ ...S.reviewCover, aspectRatio: FORMAT[format].ratio }} /></div>}</div>}{project.status === 'rendering' && <p className="mute">正在生成，请稍候…</p>}{project.error_msg && <div className="alert alert-warn">{project.error_msg}</div>}</section>}

    {project.status === 'done' && <section style={S.section}><div style={S.sectionTitle}><span style={S.step}>6</span><b>选择发布平台</b></div><p className="mute" style={S.help}>{format === 'landscape' ? '横版只显示 YouTube 账号。' : '竖版可发 TikTok、Instagram Reels 和 YouTube Shorts。'}只显示与成片语言一致的账号。</p><div style={S.toolbar}>{targets.map((account) => <button key={account.id} className={`chip ${chosen.includes(account.id) ? 'on' : ''}`} onClick={() => setChosen((all) => all.includes(account.id) ? all.filter((id) => id !== account.id) : [...all, account.id])}>{account.name}</button>)}</div><button className="btn btn-primary" disabled={!chosen.length || !!busy} onClick={async () => { const result = await action('create_tasks', { account_ids: chosen }); if (result) router.push(`/publish?content_id=${result.content_id}`) }}>{busy === 'create_tasks' ? '正在生成各平台文案…' : '建立任务并去发布'}</button></section>}
    {showLibrary && <LibraryPicker onClose={() => setShowLibrary(false)} onConfirm={async (ids) => { const result = await action('attach_library', { material_ids: ids }); if (result) { setShowLibrary(false); setMsg({ ok: true, text: `已从素材库加入 ${ids.length} 个素材` }) } }} />}
  </div>
}

function emptyProject(): Project { return { id: '', title: '', brief: '', language: 'en', duration_seconds: 30, source_assets: [], plan: [], status: 'new', output_format: 'vertical', cover_segment: 0, music_mood: '', music_reason: '' } }

function FormatPicker({ value, onChange }: { value: 'vertical' | 'landscape'; onChange: (value: 'vertical' | 'landscape') => void }) {
  return <div style={S.formatGrid}>{(Object.entries(FORMAT) as ['vertical' | 'landscape', (typeof FORMAT)['vertical' | 'landscape']][]).map(([key, item]) => <button type="button" key={key} style={{ ...S.formatCard, ...(value === key ? S.formatActive : {}) }} onClick={() => onChange(key)}><span style={{ ...S.ratio, aspectRatio: item.ratio }} /><span style={S.formatCopy}><b>{item.label}</b><small>{item.size}</small><small>{item.platforms}</small></span>{value === key && <i>✓</i>}</button>)}</div>
}

function EditorFields(p: { title: string; setTitle: (v: string) => void; brief: string; setBrief: (v: string) => void; language: string; setLanguage: (v: string) => void; duration: number; setDuration: (v: number) => void; languages: { code: string; label: string }[] }) {
  return <div style={S.form}><label><span style={S.textLabel}>视频名称</span><input className="input" value={p.title} onChange={(e) => p.setTitle(e.target.value)} /></label><label><span style={S.textLabel}>成片语言</span><select className="input" value={p.language} onChange={(e) => p.setLanguage(e.target.value)}>{p.languages.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></label><label><span style={S.textLabel}>时长</span><select className="input" value={p.duration} onChange={(e) => p.setDuration(Number(e.target.value))}><option value={30}>30 秒</option><option value={45}>45 秒</option><option value={60}>60 秒</option></select></label><label style={{ gridColumn: '1 / -1' }}><span style={S.textLabel}>宣传主题与必须遵守的事实</span><textarea className="input" rows={5} value={p.brief} onChange={(e) => p.setBrief(e.target.value)} placeholder="例：介绍冬季亲子定制服务，突出接送、慢节奏和天气备案。不要编价格。" /></label></div>
}

function LibraryPicker({ onClose, onConfirm }: { onClose: () => void; onConfirm: (ids: string[]) => void }) {
  const [items, setItems] = useState<LibraryAsset[]>([]); const [picked, setPicked] = useState<string[]>([]); const [loading, setLoading] = useState(true)
  useEffect(() => { void fetch('/api/materials?kind=media&usable=true&limit=120').then((response) => response.json()).then((body) => setItems(body.materials ?? [])).finally(() => setLoading(false)) }, [])
  return <div style={S.modalBg} onClick={onClose}><div style={S.modal} onClick={(event) => event.stopPropagation()}><div style={S.head}><div><h2 style={{ margin: 0 }}>从素材库选择</h2><p className="mute">只显示已登记来源、可以用于发布的图片和视频。</p></div><button className="btn" onClick={onClose}>关闭</button></div>{loading ? <div style={S.empty}>正在读取素材…</div> : <div style={S.libraryGrid}>{items.map((item) => <button key={item.id} type="button" style={{ ...S.libraryCard, ...(picked.includes(item.id) ? S.libraryPicked : {}) }} onClick={() => setPicked((all) => all.includes(item.id) ? all.filter((id) => id !== item.id) : all.length < 12 ? [...all, item.id] : all)}>{item.url ? item.kind === 'video' ? <video src={item.url} muted playsInline preload="metadata" style={S.libraryThumb} /> : <img src={item.url} alt="" style={S.libraryThumb} /> : <div style={S.libraryThumb} />}<b>{item.title}</b><small>{item.kind === 'video' ? `视频${item.duration_ms ? ` · ${Math.round(item.duration_ms / 1000)}秒` : ''}` : `${item.width ?? ''}×${item.height ?? ''}`}</small>{picked.includes(item.id) && <span style={S.checkmark}>✓</span>}</button>)}</div>}<div style={S.modalFoot}><span>已选 {picked.length} / 12</span><button className="btn btn-primary" disabled={!picked.length} onClick={() => onConfirm(picked)}>使用这些素材</button></div></div></div>
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', marginBottom: 18 }, h1: { fontSize: 24, fontWeight: 750, margin: 0 }, cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: 14 }, card: { display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'left', border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 14, padding: 12, cursor: 'pointer' }, cover: { width: '100%', maxHeight: 280, objectFit: 'cover', borderRadius: 10 }, placeholder: { display: 'grid', placeItems: 'center', maxHeight: 280, background: 'var(--bg)', color: 'var(--mute)', borderRadius: 10 }, empty: { gridColumn: '1/-1', padding: 50, textAlign: 'center', color: 'var(--mute)' }, section: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 14, padding: 20, marginBottom: 16 }, sectionTitle: { display: 'flex', gap: 10, alignItems: 'center', fontSize: 16 }, step: { display: 'grid', placeItems: 'center', width: 26, height: 26, borderRadius: 99, color: '#fff', background: 'var(--accent)', fontSize: 12 }, help: { fontSize: 12, lineHeight: 1.7, margin: '8px 0 14px' }, formatGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 10, margin: '14px 0' }, formatCard: { position: 'relative', display: 'flex', alignItems: 'center', gap: 14, padding: 14, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg)', textAlign: 'left', cursor: 'pointer' }, formatActive: { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent)' }, formatCopy: { display: 'flex', flexDirection: 'column', gap: 3, lineHeight: 1.35 }, ratio: { display: 'block', width: 44, maxHeight: 62, background: '#cdd9d5', borderRadius: 4 }, form: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12, marginTop: 14 }, textLabel: { display: 'block', fontSize: 11, color: 'var(--mute)', marginBottom: 5 }, actions: { display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }, toolbar: { display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0 14px' }, assetGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(130px,1fr))', gap: 9, marginBottom: 14 }, assetCard: { overflow: 'hidden', border: '1px solid var(--line)', borderRadius: 9, background: 'var(--bg)', fontSize: 11 }, assetThumb: { width: '100%', aspectRatio: '16/10', objectFit: 'cover', display: 'block', background: '#111' }, editorLoading: { height: 610, display: 'grid', placeItems: 'center', borderRadius: 12, background: '#0b1112', color: '#c7d3cf' }, plan: { display: 'grid', gap: 10, margin: '16px 0' }, segment: { display: 'grid', gridTemplateColumns: '52px 1fr', gap: 12, padding: 14, border: '1px solid var(--line)', borderRadius: 10, background: 'var(--bg)' }, segmentNumber: { fontFamily: 'serif', color: 'var(--accent)', fontSize: 28, fontWeight: 800 }, segmentFields: { display: 'grid', gap: 9 }, segmentMeta: { display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }, smallInput: { width: 250, height: 34, marginLeft: 6 }, secondsInput: { width: 70, height: 34, marginLeft: 6 }, optionsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 12, marginTop: 14 }, musicTip: { marginTop: 12, padding: 12, borderRadius: 9, background: 'rgba(168,132,85,.11)', color: 'var(--text)', fontSize: 12, lineHeight: 1.7 }, review: { display: 'flex', alignItems: 'flex-start', gap: 18, flexWrap: 'wrap', marginTop: 14 }, video: { display: 'block', width: 'min(520px,100%)', maxHeight: 680, background: '#000', borderRadius: 10 }, reviewCover: { width: 220, objectFit: 'cover', borderRadius: 9, display: 'block' }, modalBg: { position: 'fixed', inset: 0, zIndex: 80, display: 'grid', placeItems: 'center', padding: 24, background: 'rgba(5,12,12,.78)' }, modal: { width: 'min(1080px,96vw)', maxHeight: '90vh', overflow: 'auto', padding: 20, borderRadius: 16, background: 'var(--panel)', border: '1px solid var(--line)' }, libraryGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10 }, libraryCard: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 5, overflow: 'hidden', padding: 8, textAlign: 'left', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--bg)', cursor: 'pointer' }, libraryPicked: { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px var(--accent)' }, libraryThumb: { width: '100%', aspectRatio: '4/3', objectFit: 'cover', borderRadius: 7, background: '#111' }, checkmark: { position: 'absolute', top: 14, right: 14, display: 'grid', placeItems: 'center', width: 24, height: 24, borderRadius: 99, color: '#fff', background: 'var(--accent)' }, modalFoot: { position: 'sticky', bottom: -20, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 14, padding: '14px 0 2px', marginTop: 14, background: 'var(--panel)' },
}
