'use client'

import { useEffect, useState } from 'react'
import PageAssistant from './page-assistant'
import { storySceneDescription, type StoryEditorSettings } from '@/lib/story-editor'
import { remainingTime, type StoryTiming } from '@/lib/story-timing'
import StoryTextControls from './story-text-controls'

export interface Picture { id: string; title: string; url: string | null; source?: string }
export interface StoryPage {
  id: string; page_no: number; role: string; title: string; subtitle: string; bullets: string[]
  visual_brief: string; prompt: string; prompt_sections?: Record<string, string>
  prompt_note: string; status: string; progress: number; error_msg: string | null
  background_mode?: 'library' | 'generate'; generated_material_id?: string | null
  background_material_id?: string | null
  brand_layout: { position?: string; style?: string; show_logo?: boolean; show_qr?: boolean; show_website?: boolean; editor?: StoryEditorSettings }
  background: Picture | null; base_image?: Picture | null; page_references?: Picture[]
  layout_analysis?: { textTone?: string; textPosition?: string }
  image_url: string | null
  queued_at?: string | null; started_at?: string | null; finished_at?: string | null
}

export default function StoryPageEditor({ page: p, disabled, update, render, upload, enlarge, timing, confirm, contentId, editing, canvas, language='zh-CN' }: {
  page: StoryPage; disabled: boolean; update: (patch: Partial<StoryPage>) => void
  render: (mode: 'compose' | 'generate') => void; upload: (file: File) => Promise<void>
  enlarge: (url: string) => void
  editing?: boolean; canvas: { width: number; height: number }
  language?: string
  confirm: () => void; contentId: string
  timing?: StoryTiming
}) {
  const [tab, setTab] = useState('image')
  const [picker, setPicker] = useState<'background' | 'reference' | null>(null)
  const [showBase, setShowBase] = useState(false)
  const [now, setNow] = useState(Date.now())
  const processing = ['queued', 'running', 'compositing'].includes(p.status)
  useEffect(() => {
    if (!processing) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [processing, p.id])
  useEffect(() => { setPicker(null); setShowBase(false) }, [p.id])
  const e = p.brand_layout.editor ?? {}
  useEffect(() => {
    if (tab !== 'text' || typeof FontFace === 'undefined') return
    for (const font of new Set([e.font||'serif',e.subtitleFont,e.bulletsFont].filter(Boolean))) {
      const family=`Story-${font}-${language}`
      if (document.fonts.check(`16px "${family}"`) && [...document.fonts].some(face=>face.family===family)) continue
      const face=new FontFace(family,`url(/api/editor-fonts/${font}?lang=${encodeURIComponent(language)})`)
      void face.load().then(loaded=>document.fonts.add(loaded)).catch(()=>{})
    }
  },[e.font,e.subtitleFont,e.bulletsFont,language,tab])
  const planning = !p.image_url
  const editMode = p.background_mode === 'library' || p.generated_material_id ? 'compose' : 'generate'
  const edit = (patch: Partial<StoryEditorSettings>) => update({ brand_layout: { ...p.brand_layout,
    editor: { ...e, ...patch, renderMode: 'correction' in patch ? 'generate' : 'compose' } } })
  const editText = (patch: Partial<StoryPage>) => update({ ...patch,
    brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: editMode } } })
  const base = p.background_mode === 'library' ? p.background : p.generated_material_id ? p.base_image : null
  const preview = showBase ? base?.url : p.image_url
  const liveColor = e.color || (p.layout_analysis?.textTone === 'dark' ? '#15201f' : '#ffffff')
  const liveBullets = e.showBullets ?? p.page_no > 1
  const livePreview = !planning && editing && tab === 'text' && Boolean(base?.url) && !showBase
  const refs = p.page_references ?? []
  const compose = e.renderMode === 'compose' || p.background_mode === 'library'
  const elapsed = Math.max(0, Math.floor((now - Date.parse(p.started_at || p.queued_at || new Date(now).toISOString())) / 1000))
  return <div className="story-edit-grid">
    <div className="story-preview">
      {planning && <fieldset className="story-plan-card" disabled={disabled}>
        <div className="story-plan-heading"><span>第 {p.page_no} 页策划</span><b>{e.planConfirmed ? '策划已确认' : '待审核策划'}</b></div>
        <p className="mute">核对下方图上文字及右侧背景来源后，点击确认。确认会自动保存并进入下一页，无需手动修改状态。</p>
        <label>栏目短语<input className="input" value={p.role} maxLength={18} onChange={event => editText({ role: event.target.value })} /></label>
        <label>画面标题<input className="input" value={p.title} maxLength={42} onChange={event => editText({ title: event.target.value })} /></label>
        <label>副标题<input className="input" value={p.subtitle} maxLength={68} onChange={event => editText({ subtitle: event.target.value })} /></label>
        <label>内容要点<textarea className="input" rows={3} value={p.bullets.join('\n')} onChange={event => editText({ bullets: event.target.value.split('\n').slice(0, 3) })} /></label>
        <div className="story-scene"><b>{p.background_mode === 'library' ? '选图参考' : '当前画面概览'}</b><p>{p.background_mode === 'library' ? p.visual_brief : storySceneDescription(p.prompt, p.visual_brief)}</p><small>{p.background_mode === 'library' ? '选图时可参考这段说明，成品使用你选中的照片。' : '概览来自当前提示词。要调整画面，请修改下面的生图提示词。'}</small></div>
        <label>{p.background_mode === 'library' ? '备用生图提示词（选素材库时不使用）' : '生图提示词（决定生成画面）'}<textarea className="input" rows={7} value={p.prompt} onChange={event => update({ prompt: event.target.value, brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'generate' } } })} /></label>
        <p className="mute">图上的文字由程序排版，不交给图片模型生成。</p>
        <button className="btn btn-primary" disabled={disabled || Boolean(e.planConfirmed)} onClick={confirm}>{e.planConfirmed ? '策划已确认，等待生成' : `确认第 ${p.page_no} 页策划`}</button>
      </fieldset>}
      {livePreview ? <div className="story-live-preview" style={{ aspectRatio: `${canvas.width}/${canvas.height}` }}>
        <img src={base!.url!} alt="即时预览底图" />
        <div className={`story-live-shade ${e.shade ?? 'medium'}`} style={{ opacity: e.shadeOpacity ?? (liveColor === '#15201f' ? .15 : undefined) }} />
        <div className={`story-live-type ${e.position ?? 'top'}`} style={{ textAlign: e.align ?? 'center', color: liveColor,
          ...(e.x===undefined?{}:{left:`${e.x}%`,right:'auto'}),...(e.y===undefined?{}:{top:`${e.y}%`,bottom:'auto'}),
          ...(e.textWidth===undefined?{}:{width:`${Math.min(e.textWidth,100-(e.x??7))}%`,right:'auto'}) }}>
          <small>{p.role}</small><strong style={{ fontSize: `${8 * (e.size ?? 1)}cqw`,opacity:e.opacity??1,lineHeight:e.lineHeight??1.15,letterSpacing:`${(e.letterSpacing??0)/10.8}cqw`,fontFamily:`"Story-${e.font||'serif'}-${language}",serif`,textShadow:e.shadow==='none'?'none':e.shadow==='strong'?'0 2px 6px #000':'0 1px 3px #0008' }}>{p.title}</strong>
          {e.subtitleX===undefined&&e.subtitleY===undefined&&<p style={{color:e.subtitleColor||liveColor,opacity:e.subtitleOpacity??1,fontSize:`${3.2*(e.subtitleSize??1)}cqw`,lineHeight:e.subtitleLineHeight??1.6,fontFamily:e.subtitleFont?`"Story-${e.subtitleFont}-${language}",sans-serif`:undefined}}>{p.subtitle}</p>}
          {liveBullets && e.bulletsPosition === 'with-title' && e.bulletsX===undefined&&e.bulletsY===undefined && <p style={{color:e.bulletsColor||liveColor,opacity:e.bulletsOpacity??1,fontSize:`${3*(e.bulletsSize??1)}cqw`,lineHeight:e.bulletsLineHeight??1.6,fontFamily:e.bulletsFont?`"Story-${e.bulletsFont}-${language}",sans-serif`:undefined}}>{p.bullets.join(' · ')}</p>}
        </div>
        {(e.subtitleX!==undefined||e.subtitleY!==undefined)&&<div className="story-live-subtitle" style={{position:'absolute',left:`${e.subtitleX??7}%`,top:`${e.subtitleY??48}%`,width:`${Math.min(e.textWidth??86,100-(e.subtitleX??7))}%`,color:e.subtitleColor||liveColor,opacity:e.subtitleOpacity??1,fontSize:`${3.2*(e.subtitleSize??1)}cqw`,lineHeight:e.subtitleLineHeight??1.6,textAlign:e.align??'center',fontFamily:e.subtitleFont?`"Story-${e.subtitleFont}-${language}",sans-serif`:undefined}}>{p.subtitle}</div>}
        {liveBullets && (e.bulletsPosition !== 'with-title'||e.bulletsX!==undefined||e.bulletsY!==undefined) && <div className="story-live-bullets" style={{ color:e.bulletsColor||liveColor,opacity:e.bulletsOpacity??1,fontSize:`${3*(e.bulletsSize??1)}cqw`,lineHeight:e.bulletsLineHeight??1.6,fontFamily:e.bulletsFont?`"Story-${e.bulletsFont}-${language}",sans-serif`:undefined,
          ...(e.bulletsX===undefined?{}:{left:`${e.bulletsX}%`,right:'auto'}),...(e.bulletsY===undefined?{}:{top:`${e.bulletsY}%`,bottom:'auto'}),width:`${Math.min(e.textWidth??86,100-(e.bulletsX??7))}%` }}>{p.bullets.map((b, i) => <p key={i}>{b}</p>)}</div>}
        <span className="story-live-badge">即时布局预览 · 字体与品牌以保存成品为准</span>
      </div> : !planning && <button className="story-preview-image" onClick={() => preview && enlarge(preview)}>
        {preview ? <img src={preview} alt={showBase ? '无字底图' : `第 ${p.page_no} 页成品`} /> : <span>先选图片或生成背景，成品会显示在这里</span>}
      </button>}
      {!planning && <div className="story-toolbar"><button className="btn btn-sm" disabled={!base?.url} onClick={() => setShowBase(!showBase)}>{showBase ? '查看成品' : '查看无字底图'}</button>
        <span className="mute">{p.background_mode === 'library' ? '素材库图片' : 'AI 生成背景'}</span></div>}
      {editing && !planning && tab === 'image' && <p className="story-pending-note">预览仍是上次成品；应用本页修改后更新。</p>}
      {p.status !== 'done' && p.image_url && <p className="mute">当前显示上次成品；更新成功后才会替换。</p>}
      {p.error_msg && <div role="alert" className="alert alert-danger">{/timeout|timed out|aborted/i.test(p.error_msg) ? '图片服务响应超时，本次未完成，旧成品已保留。可以重试本页。' : p.error_msg}</div>}
      {processing && <div role="status" className="story-job-status">
        <b>{p.status === 'queued' ? '排队等待开始' : p.status === 'compositing' || compose ? '正在更新文字排版' : '正在生成新背景'} · {p.progress}%</b>
        <progress max={100} value={p.progress} aria-label="本页生成进度" />
        <p>已等待 {elapsed} 秒</p><p>{p.status === 'queued' ? '开始处理后显示预计剩余时间' : remainingTime(timing?.[compose ? 'compose' : 'generate'], elapsed)}</p>
      </div>}
    </div>
    <div className="story-controls">
      <div className="story-toolbar">{planning ? <b>选择本页背景</b> : [['image', '换图片'], ['text', '改图上文字']].map(([key, title]) => <button key={key} aria-pressed={tab === key} className={`btn ${tab === key ? 'btn-primary' : ''}`} onClick={() => setTab(key)}>{title}</button>)}</div>
      <fieldset disabled={disabled}>
      {planning || tab === 'image' ? <>
        <p className="mute">{planning ? '选择本页图片来源，确认后统一生成。' : '更换背景会更新成品。只改文字，请切换到“改图上文字”。'}</p>
        <div className="story-source-options">
          <button className="story-source" aria-pressed={p.background_mode === 'library'} onClick={() => p.background ? update({ background_mode: 'library', brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'compose' } } }) : setPicker('background')}><b>素材库原图</b><span>选自己的照片，直接排版</span></button>
          <button className="story-source" aria-pressed={p.background_mode !== 'library'} onClick={() => update({ background_mode: 'generate', brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'generate' } } })}><b>AI 生成背景</b><span>按提示词生成无字画面</span></button>
        </div>
        {p.background_mode === 'library' && <>
          <div className="story-toolbar"><button className="btn" onClick={() => setPicker('background')}>{p.background ? '更换素材库图片' : '从素材库挑图'}</button></div>
          {p.background?.url && <img className="story-picked" src={p.background.url} alt={p.background.title} />}
          <p>{p.background?.title ?? '请先从素材库选择图片'}</p>
          {!planning && <button className="btn btn-primary" disabled={!p.background} onClick={() => render('compose')}>使用选图并更新排版</button>}
        </>}
        {p.background_mode !== 'library' && <>
          <p className="mute">{planning ? '审核生图提示词后再确认。参考图为可选项，只借鉴画面。' : '这里只改背景。调整文字可保留底图，不必重新生图。'}</p>
          <details className="story-reference-details"><summary>参考图（可选，最多 3 张）</summary><div className="story-toolbar"><button className="btn" disabled={refs.length >= 3} onClick={() => setPicker('reference')}>从素材库选参考图</button>
            <label className="btn">上传本页参考图<input type="file" disabled={refs.length >= 3} accept="image/jpeg,image/png,image/webp,image/avif" style={{ width: 180 }} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file) }} /></label></div>
          <div className="story-ref-list">{refs.map(ref => <div key={ref.id}>{ref.url && <img loading="lazy" decoding="async" src={ref.url} alt={ref.title} />}<button className="btn btn-sm" onClick={() => {
            const next = refs.filter(r => r.id !== ref.id)
            update({ page_references: next, brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'generate', referenceIds: next.map(r => r.id) } } })
          }}>移除</button></div>)}</div>
          <p className="mute">{e.referenceIds === undefined ? '未单独指定时沿用整套灵感参考。' : refs.length ? '这组参考只用于当前页。' : '本页不使用参考图。'} 最多 3 张，只借鉴构图、色彩和光线。</p>
          <button className="btn btn-sm" onClick={() => update({ page_references: [], brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'generate', referenceIds: [] } } })}>本页不使用参考图</button></details>
          {!planning && <details><summary>查看与修改完整提示词</summary><textarea className="input" rows={8} value={p.prompt} onChange={event => update({ prompt: event.target.value, brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'generate' } } })} /></details>}
          {!planning && <button className="btn btn-primary" onClick={() => render('generate')}>{p.generated_material_id ? '重新生成本页背景' : '生成本页背景'}</button>}
        </>}
        {planning && <div className="story-confirm-action"><p>核对本页文字、图片来源和提示词后确认。修改已确认的内容，需要再次确认。</p><button className="btn btn-primary" disabled={processing || Boolean(e.planConfirmed)} onClick={confirm}>{e.planConfirmed ? '本页已确认' : '确认本页，审核下一页'}</button></div>}
      </> : <>
        <label>栏目短语<input className="input" value={p.role} maxLength={18} onChange={event => editText({ role: event.target.value })} /></label>
        <label>画面标题<input className="input" value={p.title} maxLength={42} onChange={event => editText({ title: event.target.value })} /></label>
        <label>副标题<input className="input" value={p.subtitle} maxLength={68} onChange={event => editText({ subtitle: event.target.value })} /></label>
        <label>页内要点（每行一条，最多 3 条）<textarea className="input" rows={3} value={p.bullets.join('\n')} onChange={event => editText({ bullets: event.target.value.split('\n').slice(0, 3) })} /></label>
        <div className="story-options">
          <>
            <label>页内要点位置<select aria-label="页内要点位置" className="input" value={e.bulletsPosition ?? 'bottom'} onChange={event => edit({ bulletsPosition: event.target.value as StoryEditorSettings['bulletsPosition'],bulletsX:undefined,bulletsY:undefined })}><option value="bottom">画面下方</option><option value="with-title">跟随标题</option></select></label>
            <label style={{ flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" checked={e.showBullets ?? p.page_no > 1} onChange={event => edit({ showBullets: event.target.checked })} /> 显示页内要点</label>
          </>
        </div>
        <StoryTextControls settings={e} edit={edit} canvas={canvas}/>
        <p className="mute">先选择标题、副标题或要点，再调整样式；预览即时变化，保存后生成正式成品。字体按成品语言补字，接近边缘的长文字请核对是否超出画布。</p>
        <details><summary>品牌位置</summary><label>二维码与网址位置<select aria-label="二维码与网址位置" className="input" value={p.brand_layout.position ?? 'auto'} onChange={event => update({ brand_layout: { ...p.brand_layout, position: event.target.value } })}>{[['auto', '自动'], ['top-left', '左上'], ['top-right', '右上'], ['bottom-left', '左下'], ['bottom-right', '右下']].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></details>
        <button className="btn btn-primary" disabled={!base} onClick={() => render('compose')}>保存文字成品（保留底图）</button>
        {!base && <p className="mute">请先生成背景或从素材库选择图片。</p>}
      </>}
      </fieldset>
      {!planning && <PageAssistant key={p.id} contentId={contentId} page={p} disabled={disabled} apply={proposal => { update({ ...proposal, ...(proposal.changeBackground ? { background_mode: 'generate' as const } : {}), brand_layout: { ...p.brand_layout, editor: { ...e, correction: proposal.correction, renderMode: proposal.changeBackground ? 'generate' : 'compose' } } }); setTab(proposal.changeBackground ? 'image' : 'text') }} />}
    </div>
    {picker && <MaterialPicker purpose={picker} disabled={disabled} close={() => setPicker(null)} choose={picture => {
      if (picker === 'background') update({ background: picture, background_material_id: picture.id, background_mode: 'library', brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'compose' } } })
      else {
        const next = [...refs.filter(r => r.id !== picture.id), picture].slice(-3)
        update({ page_references: next, brand_layout: { ...p.brand_layout, editor: { ...e, renderMode: 'generate', referenceIds: next.map(r => r.id) } } })
      }
      setPicker(null)
    }} />}
  </div>
}

function MaterialPicker({ purpose, disabled, close, choose }: { purpose: string; disabled: boolean; close: () => void; choose: (picture: Picture) => void }) {
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [pictures, setPictures] = useState<Picture[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    const timer = setTimeout(() => {
      void fetch(`/api/materials?kind=image&usable=true&limit=24&offset=${offset}&q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? '图库读取失败'); setPictures(j.materials ?? []); setTotal(j.total ?? 0) })
        .catch(err => { if (!controller.signal.aborted) setError(err.message ?? '图库读取失败') })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, offset])
  return <div className="story-modal"><section role="dialog" aria-modal="true" aria-label="选择素材" className="story-picker" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); close() }
    if (event.key === 'Tab') {
      const targets = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)'))
      const first = targets[0], last = targets[targets.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}>
    <div className="story-toolbar"><b>{purpose === 'background' ? '选择发布背景' : '选择本页参考图'}</b><button className="btn" onClick={close}>关闭</button></div>
    <input autoFocus className="input" aria-label="搜索素材" placeholder="按图片名称或标签搜索" value={query} onChange={event => { setQuery(event.target.value); setOffset(0) }} />
    {error && <div className="alert alert-danger">{error}</div>}
    <div className="story-picture-grid">{!loading && pictures.map(p => <button key={p.id} aria-label={p.title} disabled={disabled || (purpose === 'background' && p.source === 'external')} onClick={() => choose(p)}>{p.url && <img loading="lazy" decoding="async" src={p.url} alt="" />}<span>{p.title}</span>{p.source === 'external' && <small>灵感参考</small>}</button>)}</div>
    {loading ? <p>正在读取素材…</p> : !pictures.length && <p>没有找到图片，请换个关键词或先到素材库上传。</p>}
    <div className="story-toolbar"><button className="btn" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 24))}>上一页</button><span>{Math.floor(offset / 24) + 1} / {Math.max(1, Math.ceil(total / 24))}</span><button className="btn" disabled={loading || offset + 24 >= total} onClick={() => setOffset(offset + 24)}>下一页</button></div>
  </section></div>
}
