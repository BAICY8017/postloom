'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { POSTER_STYLES, type PosterScene, type PosterStyle, type PosterMode, type VideoAsset } from '@/lib/video/types'
import './video-editor.css'
import TranslationNote from './translation-note'
import MusicPicker from './music-picker'
import PosterBrandOptions, { type VideoBrand } from './poster-brand-options'
import { DEFAULT_POSTER_OPTIONS, normalizePosterOptions, type PosterOptions } from '@/lib/video/options'
import { DEFAULT_COVER, normalizeCover, type PosterCover, type CoverCandidate } from '@/lib/video/cover'
import PosterCoverEditor from './poster-cover-editor'
import CaptionPreview from './caption-preview'
import CopyVoicePicker from './copy-voice-picker'
import { normalizeCopyVoice } from '@/lib/ai/copy-voice'

interface Project {
  title?: string; preferences_saved?: boolean; task_account_ids?: string[] | null
  cover_options?: PosterCover; cover_candidates?: CoverCandidate[]
  poster_options?: PosterOptions; brand?: VideoBrand; endcard_url?: string | null
  id: string; brief: string; language: string; plan: PosterScene[]; source_assets: VideoAsset[]
  status: string; progress: string; error_msg?: string; poster_style: PosterStyle; poster_mode: PosterMode
  music?: { title: string; url: string; credit: string } | null
  output_url?: string; cover_url?: string; music_asset_id?: string; publish_locked: boolean; can_withdraw?: boolean
}
interface Account { id: string; name: string; spec_id: string; language: string }
interface Material { id: string; title: string; kind: string; url?: string; duration_ms?: number; source?: string; used_count?: number }

export default function VideoEditor({ id, accounts, specs, languages }: {
  id: string; accounts: Account[]; specs: { id: string; platform: string }[]; languages: { code: string; label: string }[]
}) {
  const router = useRouter()
  const [project, setProject] = useState<Project | null>(null)
  const [brief, setBrief] = useState(''), [language, setLanguage] = useState('en')
  const [style, setStyle] = useState<PosterStyle>('editorial'), [mode, setMode] = useState<PosterMode>('single')
  const [scenes, setScenes] = useState<PosterScene[]>([]), [dirty, setDirty] = useState(false)
  const [posterOptions, setPosterOptions] = useState<PosterOptions>(DEFAULT_POSTER_OPTIONS)
  const [cover, setCover] = useState<PosterCover>(DEFAULT_COVER)
  const [caption, setCaption] = useState(''), [tags, setTags] = useState('')
  const [chosen, setChosen] = useState<string[]>([]), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const [library, setLibrary] = useState<Material[] | null>(null), [libraryKind, setLibraryKind] = useState<'media' | 'audio'>('media')
  const [picked, setPicked] = useState<string[]>([]), [query, setQuery] = useState(''), [edit, setEdit] = useState(false)
  const [libraryLoading, setLibraryLoading] = useState(false), [libraryPage, setLibraryPage] = useState(0), [libraryTotal, setLibraryTotal] = useState(0)
  const libraryOpen = library !== null
  useEffect(() => {
    if (!libraryOpen) return
    const controller = new AbortController()
    setLibraryLoading(true)
    // 旧版仅在最近200条中筛选，旧实拍搜不到，还会同时签发和加载大量原图。
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({kind:libraryKind,usable:'true',view:'library',limit:'24',offset:String(libraryPage*24),q:query.trim()})
        const response = await fetch('/api/materials?'+params,{signal:controller.signal,cache:'no-store'}), data = await response.json()
        if (!response.ok) throw new Error(data.error || '读取素材失败')
        if (!controller.signal.aborted) { setLibrary(data.materials ?? []); setLibraryTotal(data.total ?? 0) }
      } catch (e) { if (!controller.signal.aborted) { setLibrary([]); setLibraryTotal(0); setError(e instanceof Error ? e.message : '读取素材失败') } }
      finally { if (!controller.signal.aborted) setLibraryLoading(false) }
    },250)
    return () => { clearTimeout(timer); controller.abort() }
  },[libraryOpen,libraryKind,libraryPage,query])
  const [stock, setStock] = useState<{ id: number; title: string; url: string; thumbnail: string; author: string }[] | null>(null)
  const [stockQuery, setStockQuery] = useState('')
  const [stockPage, setStockPage] = useState(1), [stockMore, setStockMore] = useState(false)
  const [stockPicked, setStockPicked] = useState<number[]>([]), [stockTerm, setStockTerm] = useState('')
  const [draftPreview, setDraftPreview] = useState('')
  const [notice, setNotice] = useState('')
  const endpoint = `/api/content/${id}/video`
  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint), data = await response.json()
      if (!response.ok) throw new Error(data.error)
      const p = data.project as Project
      setProject(p); setBrief(p.brief || (p.title?.startsWith('未命名') ? '' : p.title || '')); setLanguage(p.language); setStyle(p.poster_style); setMode(p.poster_mode); setScenes(p.plan ?? [])
      setCaption(data.caption); setTags((data.hashtags ?? []).join(' ')); setDirty(false)
      setPosterOptions(normalizePosterOptions(p.poster_options))
      setCover(normalizeCover(p.cover_options))
    } catch (e) { setError(e instanceof Error ? e.message : '读取失败') }
  }, [endpoint])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (project?.status !== 'rendering') return
    const timer = setInterval(() => { void load() }, 5000)
    return () => clearInterval(timer)
  }, [project?.status, load])

  async function request(action: string, extra: Record<string, unknown> = {}) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || '操作失败')
    return data
  }
  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action); setError('')
    try {
      if (['attach', 'remove'].includes(action)) await request('save', { brief, language, poster_style: style, poster_mode: mode, poster_options: posterOptions, cover_options: cover })
      if (action === 'shuffle_music') {
        await request('save', options)
      }
      const result = await request(action, extra)
      if (action === 'shuffle_music') {
        // 换曲成功后再保存正文，旧音乐已停用时也能更换，并按新曲补齐署名。
        await request('caption', { caption, hashtags: tags.split(/\s+/).filter(Boolean).map((t) => t.replace(/^#/, '')) })
        setNotice('已换好音乐并固定，请重新合成视频。')
      }
      // 正文独立保存，不用服务端旧分镜覆盖用户尚未合成的调整。
      if (action !== 'caption') await load()
      return result
    }
    catch (e) { setError(e instanceof Error ? e.message : '操作失败') }
    finally { setBusy('') }
  }
  async function upload(files: FileList | null, music = false) {
    if (!files?.length) return
    setBusy('upload'); setError('')
    try {
      const selected = Array.from(files)
      await request('save', { brief, language, poster_style: style, poster_mode: mode, poster_options: posterOptions, cover_options: cover })
      const mime = (f: File) => f.type || (f.name.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : f.name.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4')
      const result = await request('prepare_upload', { files: selected.map((f) => ({ name: f.name, size: f.size, type: mime(f) })) })
      // 顺序直传，避免多份 500MB 文件同时抢带宽；已完成文件逐个入库，失败不用重传整批。
      for (let i = 0; i < selected.length; i++) {
        setBusy(`正在上传 ${i + 1} / ${selected.length}`)
        const response = await fetch(result.uploads[i].uploadUrl, { method: 'PUT', headers: { 'Content-Type': mime(selected[i]) }, body: selected[i] })
        if (!response.ok) throw new Error(`${selected[i].name} 上传失败，请重试`)
        await request('upload_complete', { material_ids: [result.uploads[i].id], music })
      }
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : '上传失败'); await load() }
    finally { setBusy('') }
  }
  async function openLibrary(kind: 'media' | 'audio') {
    setError(''); setLibrary([]); setLibraryKind(kind); setPicked([]); setQuery(''); setLibraryPage(0); setLibraryTotal(0)
  }
  async function findStock(page = 1) {
    setBusy('stock'); setError('')
    try {
      const term = page === 1 ? (stockQuery || brief).trim() : stockTerm
      const response = await fetch(`/api/video-stock?q=${encodeURIComponent(term)}&page=${page}`), data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setStock(data.videos); setStockPage(page); setStockMore(data.has_more); setStockPicked([]); setStockTerm(term)
    } catch (e) { setError(e instanceof Error ? e.message : '搜索失败') } finally { setBusy('') }
  }
  async function importStock(stockIds: number[]) {
    setBusy('import'); setError('')
    try {
      if ((project?.source_assets.length || 0) + stockIds.length > 12) throw new Error('最多使用 12 个素材，请先移除不需要的画面')
      await request('save', { brief, language, poster_style: style, poster_mode: mode, poster_options: posterOptions, cover_options: cover })
      for (const [index, stockId] of stockIds.entries()) {
        setBusy(`正在导入 ${index + 1} / ${stockIds.length}`)
        const response = await fetch('/api/video-stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video_id: stockId }) }), data = await response.json()
        if (!response.ok) throw new Error(data.error)
        await request('attach', { material_ids: [data.id] })
        setStockPicked((all) => all.filter((v) => v !== stockId))
      }
      await load(); setStock(null)
    } catch (e) { setError(e instanceof Error ? e.message : '导入失败'); await load() } finally { setBusy('') }
  }
  async function draftChinese() {
    setBusy('正在生成中文文案…'); setError(''); setDraftPreview('')
    try { const result = await request('draft_chinese', { title: brief.split('\n')[0], source: brief.split('\n').slice(1).join('\n'), copy_voice: posterOptions.copy_voice }); setDraftPreview(result.draft) }
    catch (e) { setError(e instanceof Error ? e.message : '生成失败，请重试') }
    finally { setBusy('') }
  }
  async function rememberBrand() {
    setBusy('正在保存常用选择…'); setError('')
    try {
      await request('save', options)
      await request('remember_preferences', { poster_options: posterOptions })
      await load(); setNotice('已记住公司宣传与封底，以后新建视频自动沿用。'); return true
    } catch (e) { setError(e instanceof Error ? e.message : '保存失败'); return false }
    finally { setBusy('') }
  }
  if (!project) return <div className="mp-shell">{error || '正在打开海报视频…'}</div>
  const running = project.status === 'rendering', locked = project.publish_locked, disabled = !!busy || running || locked
  const options = { brief, language, poster_style: style, poster_mode: mode, poster_options: posterOptions, cover_options: cover, ...(scenes.length && language === project.language ? { plan: scenes } : {}) }
  const total = scenes.reduce((n, s) => n + s.seconds, 0)
  const title = brief.split('\n')[0], chineseDraft = brief.split('\n').slice(1).join('\n').trimStart()
  const targets = accounts.filter((a) => (a.language === project.language || ['zh-TW', 'en'].includes(project.language)) && specs.some((s) => s.id === a.spec_id && ['instagram', 'youtube', 'tiktok'].includes(s.platform)))
  function changeScene(index: number, patch: Partial<PosterScene>) { setScenes((all) => all.map((s, i) => ({ ...(i === index ? { ...s, ...patch } : s), ...(mode === 'single' && patch.title !== undefined ? { title: patch.title } : {}) }))); setDirty(true) }
  return <div className="mp-shell">
    <header className="mp-header"><div><div className="mp-eyebrow">30 秒海报视频</div><h1>写个标题，做一条短视频</h1><p>填标题 → 选素材 → 生成预览。封面、分镜与发布正文一起完成。</p></div><Link className="btn" href="/content">返回内容列表</Link></header>
    {error && <div role="alert" className="alert alert-danger">{error}</div>}
    {notice && <div role="status" className="alert alert-ok">{notice}</div>}
    {locked && <section className="mp-panel"><b>{project.can_withdraw ? '成片已进入本站发布清单，尚未提交平台' : '成片已交给平台或已有发布记录'}</b><p>{project.can_withdraw ? '可以撤回后继续编辑。只想清理列表，可返回内容列表选择「移出工作台」，归档后文件和记录全部保留。' : '此版本和发布记录保留。只想清理列表，可返回内容列表选择「移出工作台」，之后仍可恢复。归档不会删除平台帖子，也不会取消 Postiz 任务。'}</p>{project.can_withdraw && <button className="btn" disabled={!!busy} onClick={() => { if (confirm('撤销这条视频尚未提交平台的发布任务，保留视频、正文和原始素材，返回编辑？')) void act('withdraw') }}>撤回到编辑</button>}</section>}
    {running && <div className="mp-progress" role="status"><b>正在生成</b><p>{project.progress}</p><small>任务已保存在后台，离开页面后也会继续。完成后回来预览即可。</small></div>}
    {project.error_msg && <div className="alert alert-warn">{project.error_msg} · 可以调整素材后重新生成。</div>}
    <div className="mp-layout"><div>
      <section className="mp-panel"><h2>1　标题与文案</h2><label>这条视频讲什么？<input disabled={disabled} className="input mp-title-input" value={title} maxLength={200} placeholder="填写本篇主题，或粘贴原文的标题" onChange={(e) => { setBrief(`${e.target.value}\n\n${chineseDraft}`); setDraftPreview(''); setDirty(true) }} /></label>
        <details key={chineseDraft ? 'has-draft' : 'no-draft'} open={!!chineseDraft}><summary>{chineseDraft ? '原始内容 / 中文创作稿' : '粘贴原始内容（选填）'}</summary><textarea disabled={disabled} className="input" rows={4} value={chineseDraft} placeholder="粘贴背景资料、已确认事实或原稿。系统据此提炼，不会把表达方式当成新事实。" onChange={(e) => { setBrief(`${title}\n\n${e.target.value}`); setDirty(true) }} /></details>
        <CopyVoicePicker value={normalizeCopyVoice(posterOptions.copy_voice)} disabled={disabled} onChange={copy_voice => { setPosterOptions(v => ({ ...v, copy_voice })); setDraftPreview(''); setDirty(true) }} />
        {!!scenes.length && normalizeCopyVoice(posterOptions.copy_voice) !== normalizeCopyVoice(project.poster_options?.copy_voice) && <p role="status" className="alert alert-warn">表达方向已更改。请点「重新自动编排并生成」更新分镜与正文；仅重新合成会保留现有文句。</p>}
        <div className="mp-actions"><button className="btn" disabled={disabled || !title.trim()} onClick={() => void draftChinese()}>{busy === '正在生成中文文案…' ? busy : chineseDraft.trim() ? '根据原文提炼中文文案' : '根据标题生成中文文案'}</button><span className="mute">先看中文创作稿，成片按下方语言生成。</span></div>
        {draftPreview && <div className="mp-draft-preview"><b>中文文案建议</b><p>{draftPreview}</p><div className="mp-actions"><button className="btn btn-primary" disabled={disabled} onClick={() => { setBrief(`${title}\n\n${draftPreview}`); setDraftPreview(''); setDirty(true) }}>采用这版文案</button><button className="btn" onClick={() => setDraftPreview('')}>保留原稿</button></div></div>}
        <div className="mp-row"><label>成片与发布正文语言<select disabled={disabled} className="input" value={language} onChange={(e) => { setLanguage(e.target.value); setDirty(true) }}>{languages.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></label><span className="mp-pill">竖屏 · 30 秒</span></div>
      </section>
      <section className="mp-panel"><h2>2　选择素材 <small>已选 {project.source_assets.length} / 12</small></h2><p>一个或多个视频、照片都可以，上传后也会存入素材库。</p>
        <div className="mp-actions"><label className={`btn btn-primary ${disabled ? 'mp-disabled' : ''}`}>上传视频<input disabled={disabled} hidden type="file" multiple accept="video/mp4,video/quicktime,image/jpeg,image/png,image/webp" onChange={(e) => { void upload(e.target.files); e.target.value = '' }} /></label><button className="btn" disabled={disabled} onClick={() => void openLibrary('media')}>从素材库选择</button></div>
        <div className="mp-assets">{project.source_assets.map((a, i) => <div key={a.key}>{a.type.startsWith('video') ? <video src={a.url || undefined} muted playsInline controls preload="metadata" /> : <img src={a.url || ''} alt={a.name} />}<span>{i + 1}. {a.name}</span><button disabled={disabled} className="btn btn-sm" onClick={() => void act('remove', { material_id: a.material_id })}>移出本次内容</button></div>)}</div>
        {!project.source_assets.length && <div className="mp-empty">先加入一个视频。没有视频时，也可以使用照片。</div>}
        <details><summary>没有合适素材？按主题找视频</summary><p>从 Pexels 搜索并导入，来源和作者自动保存。首次使用需在系统配置中连接素材搜索。</p><div className="mp-actions"><input className="input" value={stockQuery} placeholder="可留空，系统根据上方主题搜索" onChange={(e) => setStockQuery(e.target.value)} /><button className="btn" disabled={disabled || !(stockQuery || brief).trim()} onClick={() => void findStock()}>帮我找视频</button></div></details>
      </section>
      <PosterBrandOptions value={posterOptions} brand={project.brand} disabled={disabled} savedEndcardUrl={project.endcard_url} remembered={project.preferences_saved} onRemember={rememberBrand} onChange={value => { setPosterOptions(value); setDirty(true) }} />
      <section className="mp-panel"><h2>3　生成视频</h2><label>视频版式选择<select className="input" disabled={disabled} value={posterOptions.layout_mode === 'auto' ? 'auto' : 'manual'} onChange={e=>{setPosterOptions(v=>({...v,layout_mode:e.target.value as 'auto'|'manual',layout_reason:undefined}));setDirty(true)}}><option value="auto">根据内容自动选择 · 避开最近版式</option><option value="manual">我来选择版式</option></select></label><p className="mute">{posterOptions.layout_reason || (posterOptions.layout_mode === 'auto' ? '自动编排时选择画面结构与文字呈现，并固定结果；单纯重新合成保持原版式。' : '沿用下方选择的海报风格与文字呈现。')}</p><details><summary>海报风格 · {POSTER_STYLES.find(s => s.id === style)?.name}（可修改）</summary><div className="mp-styles">{POSTER_STYLES.map((s) => <button type="button" disabled={disabled} className={`mp-style mp-${s.id} ${style === s.id ? 'selected' : ''}`} key={s.id} onClick={() => { setStyle(s.id); setPosterOptions(v=>({...v,layout_mode:'manual',layout_reason:undefined})); setDirty(true) }}><span className="mp-sample"><small>TRAVEL NOTES</small><strong>{title.trim() || '本篇主题'}</strong><i>{chineseDraft.trim().split(/\n/)[0]?.slice(0, 28) || '从原文提炼每一幕的图说'}</i></span><b>{s.name}</b><small>{s.note}</small></button>)}</div>
        <div className="mp-row"><label>文字呈现<select className="input" disabled={disabled} value={mode} onChange={(e) => { setMode(e.target.value as PosterMode); setPosterOptions(v=>({...v,layout_mode:'manual',layout_reason:undefined})); setDirty(true) }}><option value="single">大主题保持，下方说明逐段展开</option><option value="chapters">多幕海报，每一幕展开一个观点</option></select></label></div></details>
<details><summary>背景音乐{project.music_asset_id ? ' · 已固定' : ' · 自动随机选曲'}</summary><MusicPicker disabled={disabled} onBusyChange={(active) => setBusy(active ? '正在准备配乐…' : '')} onChoose={async (materialId) => { await request('save', options); await request('attach', { material_ids: [materialId], music: true }); await load() }} />{project.music && <div className="mp-music-selected"><b>当前配乐：{project.music.title}</b><audio controls preload="none" src={project.music.url} />{project.music.credit && <p>发布时系统自动保留音乐署名。直接下载视频手动发布时，也请复制附带的发布正文。</p>}</div>}{project.music_asset_id && !project.music && <p role="alert">当前配乐已不可用，请换一首后重新合成。</p>}<p>生成视频时自动从音乐库随机选一首，选好后固定，重新合成也沿用。曲库为空时生成静音视频；原视频声音关闭。换曲后需重新合成。</p><div className="mp-actions"><button className="btn" disabled={disabled} onClick={() => void act('shuffle_music')}>{busy === 'shuffle_music' ? '正在换曲…' : '换一首'}</button>{!!scenes.length && project.status !== 'done' && <button className="btn btn-primary" disabled={disabled || total !== 30 || language !== project.language} onClick={() => void act('render', { ...options, plan: scenes })}>用这首音乐重新合成</button>}<label className={`btn ${disabled ? 'mp-disabled' : ''}`}>上传音乐<input hidden disabled={disabled} type="file" accept="audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a" onChange={(e) => { void upload(e.target.files, true); e.target.value = '' }} /></label><button className="btn" disabled={disabled} onClick={() => void openLibrary('audio')}>从素材库选音乐</button></div></details>
        <div className="mp-actions"><button className="btn btn-primary" disabled={disabled || !title.trim() || !project.source_assets.length} onClick={() => void act('generate', options)}>{running ? '正在生成…' : scenes.length ? '重新自动编排并生成' : '自动生成 30 秒海报视频'}</button>{!scenes.length && <button className="btn" disabled={disabled || !title.trim() || !project.source_assets.length} onClick={() => {
          // 已有事实稿时不必依赖视觉网关；只建空白五幕，运营核对填写后仍走原合成与发布校验。
          setScenes(Array.from({ length: 5 }, (_, i) => ({ media_index: i % project.source_assets.length, start: 0, seconds: 6, title: title.slice(0, 40), subtitle: '', body: '', focus: 'center' as const })))
          setMode('chapters'); setCover(v => ({ ...v, title: title.slice(0, 40), source_key: project.source_assets[0].key })); setEdit(true); setDirty(true)
          setNotice('已建立五幕草稿，请逐幕填写并核对文字，再按当前编辑重新合成。')
        }}>手动编排五幕</button>}<button className="btn" disabled={disabled || !dirty} onClick={() => void act('save', options)}>保存创作要求</button></div>
        {busy && <p role="status">{busy.startsWith('正在') ? busy : '正在处理，请稍候…'}</p>}
      </section>
      {!!scenes.length && <details className="mp-advanced"><summary>调整主题封面（自动生成后再改）</summary><PosterCoverEditor id={id} language={language} value={cover} assets={project.source_assets} candidates={project.cover_candidates || []} url={project.cover_url} disabled={disabled} canRender={!!scenes.length && total === 30 && language === project.language} onChange={value => { setCover(value); setDirty(true) }} onPreview={value => void act('cover', { ...options, cover_options: value })} onRender={() => void act('render', options)} /></details>}
    </div><aside className="mp-preview"><section className="mp-panel"><h2>成片预览</h2>{project.output_url ? <video key={project.output_url} src={project.output_url} poster={project.cover_url} controls playsInline /> : <div className="mp-preview-empty"><span>30″</span><p>生成后在这里播放</p><small>大标题 · 展开文案 · 动态背景</small></div>}{project.output_url && <div className="mp-actions"><a className="btn" href={project.output_url} download="海报视频.mp4" target="_blank" rel="noreferrer">下载视频</a><a className="btn" href={project.cover_url} target="_blank" rel="noreferrer">查看封面</a></div>}</section></aside></div>
    {!!scenes.length && <section className="mp-panel"><div className="mp-row"><h2>微调画面与文字</h2><button className="btn" onClick={() => setEdit(!edit)}>{edit ? '收起微调' : '展开微调'}</button><span className="mp-pill">分幕基准 {total} / 30 秒{posterOptions.endcard !== 'off' ? ' · 2 秒片头 + 25 秒内容 + 3 秒封底' : ' · 2 秒片头 + 28 秒内容'}</span></div>{edit && <><p>可修改取片起点和裁切位置。长视频从指定时间取片，短素材不足时循环。单主题模式修改标题会自动同步到各幕。外文可点「中文对照」辅助校对。</p><div className="mp-scenes">{scenes.map((s, i) => <div key={i}><h3>第 {i + 1} 幕</h3><label>背景画面<select disabled={disabled} className="input" value={s.media_index} onChange={(e) => changeScene(i, { media_index: Number(e.target.value), start: 0 })}>{project.source_assets.map((a, j) => <option key={a.key} value={j}>{a.name}</option>)}</select></label><div className="mp-row"><label>从第几秒开始<input className="input" disabled={disabled} type="number" min={0} step={0.1} value={s.start} onChange={(e) => changeScene(i, { start: Number(e.target.value) })} /></label><label>本幕秒数<input disabled={disabled} className="input" type="number" min={3} max={15} value={s.seconds} onChange={(e) => changeScene(i, { seconds: Number(e.target.value) })} /></label></div><label>裁切重心<select disabled={disabled} className="input" value={s.focus} onChange={(e) => changeScene(i, { focus: e.target.value as PosterScene['focus'] })}><option value="center">居中</option><option value="left">靠左</option><option value="right">靠右</option></select></label><label>大标题<input disabled={disabled} className="input" maxLength={40} value={s.title} onChange={(e) => changeScene(i, { title: e.target.value })} /></label><label>副标题<input disabled={disabled} className="input" maxLength={50} value={s.subtitle} onChange={(e) => changeScene(i, { subtitle: e.target.value })} /></label><label>展开说明<textarea disabled={disabled} className="input" maxLength={110} value={s.body} onChange={(e) => changeScene(i, { body: e.target.value })} /></label>{!language.startsWith('zh') && <TranslationNote id={id} texts={[s.title, s.subtitle, s.body]} labels={['大标题', '副标题', '展开说明']} />}<div className="mp-actions"><button className="btn btn-sm" disabled={disabled || i === 0} onClick={() => { const next = [...scenes]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setScenes(next); setDirty(true) }}>向前移</button></div></div>)}</div><button className="btn btn-primary" disabled={disabled || total !== 30} onClick={() => void act('render', { ...options, plan: scenes })}>按当前编辑重新合成</button></>}</section>}
    {project.status === 'done' && <section className="mp-panel"><h2>确认正文与发布账号</h2><p>画面和正文使用同一种语言。确认后进入发布任务，再选择立即发布或排期。</p><label>发布正文<textarea className="input" rows={5} disabled={locked} value={caption} onChange={(e) => setCaption(e.target.value)} /></label><CaptionPreview text={caption} />{!language.startsWith('zh') && <TranslationNote id={id} texts={[caption]} labels={['发布正文']} />}<label>话题标签（空格分隔）<input className="input" disabled={locked} value={tags} onChange={(e) => setTags(e.target.value)} /></label><div className="mp-actions"><button className="btn" disabled={!!busy || locked} onClick={() => void act('caption', { caption, hashtags: tags.split(/\s+/).filter(Boolean).map((t) => t.replace(/^#/, '')) })}>保存正文</button><a className="btn" href={`/api/content/${id}/export`}>下载成片包（含已保存正文）</a></div><div className="mp-actions">{targets.map((a) => <button key={a.id} disabled={locked} className={`chip ${chosen.includes(a.id) ? 'on' : ''}`} onClick={() => setChosen((all) => all.includes(a.id) ? all.filter((v) => v !== a.id) : [...all, a.id])}>{a.name}</button>)}</div>{!targets.length && <p>还没有可用的 Instagram、YouTube 或 TikTok 账号，请到账号设置中配置。</p>}{dirty && <p className="alert alert-warn">有未生成的修改，请先重新合成，再交给发布任务。</p>}<button className="btn btn-primary" disabled={!!busy || (!locked && (!chosen.length || dirty || !caption.trim()))} onClick={async () => { if (locked) { router.push(`/publish?content_id=${id}`); return } const result = await act('publish', { account_ids: chosen, caption, hashtags: tags.split(/\s+/).filter(Boolean).map((t) => t.replace(/^#/, '')) }); if (result) router.push(`/publish?content_id=${id}`) }}>{locked ? '查看发布任务' : '确认成片，进入发布任务'}</button>{locked && Array.isArray(project.task_account_ids) && <div className="mp-panel"><h3>追加其他发布账号</h3><p>沿用这条已确认的成片与正文，只为尚无任务的账号建立待发任务。不会重新提交已有任务。</p><div className="mp-actions">{targets.filter(a => !project.task_account_ids!.includes(a.id)).map(a => <button key={a.id} disabled={!!busy} className={`chip ${chosen.includes(a.id) ? 'on' : ''}`} onClick={() => setChosen(all => all.includes(a.id) ? all.filter(v => v !== a.id) : [...all, a.id])}>{a.name}</button>)}</div><button className="btn" disabled={!!busy || !chosen.some(a => !project.task_account_ids!.includes(a))} onClick={async () => { const result = await act('append_accounts', { account_ids: chosen.filter(a => !project.task_account_ids!.includes(a)) }); if (result) { setChosen([]); router.push(`/publish?content_id=${id}`) } }}>为所选账号追加待发任务</button></div>}</section>}
    {library && <div className="mp-modal"><section className="mp-panel"><div className="mp-row"><h2>{libraryKind === 'audio' ? '选择背景音乐' : '选择素材'}</h2><button className="btn" onClick={() => setLibrary(null)}>关闭</button></div><input className="input" placeholder="搜索素材名称" value={query} onChange={(e) => {setQuery(e.target.value);setLibraryPage(0)}} />{libraryLoading && <p role="status">正在检索全库素材…</p>}<p>已选{picked.length}项 · 共{libraryTotal}项匹配</p><div className="mp-library" aria-busy={libraryLoading}>{!libraryLoading && !library.length && <p>没有匹配的可用素材，请尝试地点或活动关键词。</p>}{!libraryLoading && library.map((m) => <div key={m.id} className={picked.includes(m.id) ? 'selected' : ''}>{m.kind === 'video' ? <p>视频素材（加入后预览）</p> : m.kind === 'audio' ? <p>音频素材（加入后试听）</p> : <img src={m.url} alt={m.title} loading="lazy" decoding="async" />}<b>{m.title}</b><small>{({own:'自有拍摄',licensed:'已授权',stock:'图库授权',generated:'AI生成',supplier:'供应方素材'} as Record<string,string>)[m.source||''] || '来源待确认'} · 使用{m.used_count ?? 0}次</small><button className="btn" onClick={() => setPicked((all) => libraryKind === 'audio' ? [m.id] : all.includes(m.id) ? all.filter((v) => v !== m.id) : all.length < 12 ? [...all, m.id] : all)}>{picked.includes(m.id) ? '已选 ✓' : '选择'}</button></div>)}</div><div className="mp-row"><button className="btn" disabled={libraryLoading || libraryPage===0} onClick={()=>setLibraryPage(p=>p-1)}>上一页</button><span>{libraryPage+1} / {Math.max(1,Math.ceil(libraryTotal/24))}</span><button className="btn" disabled={libraryLoading || (libraryPage+1)*24>=libraryTotal} onClick={()=>setLibraryPage(p=>p+1)}>下一页</button></div><button disabled={!!busy || libraryLoading || !picked.length} className="btn btn-primary" onClick={async () => { if (await act('attach', { material_ids: picked, music: libraryKind === 'audio' })) setLibrary(null) }}>加入当前内容</button></section></div>}
    {stock && <div className="mp-modal"><section className="mp-panel"><div className="mp-row"><h2>推荐素材</h2><button className="btn" disabled={!!busy} onClick={() => setStock(null)}>关闭</button></div><p>视频来自 <a href="https://www.pexels.com" target="_blank" rel="noreferrer">Pexels</a>。确认地点与主题相符后导入。可多选，本批已选 {stockPicked.length} 个；换批会清空本批勾选，已加入的素材保留。</p>{error && <p role="alert" className="alert alert-danger">{error}</p>}{busy && <p role="status">{busy.startsWith('正在') ? busy : '正在读取素材…'}</p>}<div className="mp-actions"><button className="btn" disabled={!!busy || stockPage === 1} onClick={() => void findStock(stockPage - 1)}>上一批</button><span>第 {stockPage} 批</span><button className="btn" disabled={!!busy || !stockMore} onClick={() => void findStock(stockPage + 1)}>换一批</button><button className="btn btn-primary" disabled={!!busy || !stockPicked.length} onClick={() => void importStock(stockPicked)}>将已选 {stockPicked.length} 个下载入库并使用</button></div><div className="mp-library">{stock.map((v) => <div key={v.id} className={stockPicked.includes(v.id) ? 'selected' : ''}><img src={v.thumbnail} alt={v.title} /><a href={v.url} target="_blank" rel="noreferrer">{v.author} · 查看原视频</a><button className="btn" disabled={!!busy} onClick={() => setStockPicked((all) => all.includes(v.id) ? all.filter((n) => n !== v.id) : all.length + project.source_assets.length < 12 ? [...all, v.id] : all)}>{stockPicked.includes(v.id) ? '已选 ✓' : '选择视频'}</button></div>)}</div>{!stock.length && <p>没有找到合适视频，试试更明确的地点或场景。</p>}</section></div>}
  </div>
}
