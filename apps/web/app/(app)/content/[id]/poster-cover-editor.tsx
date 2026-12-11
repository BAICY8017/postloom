'use client'

import type { PosterCover, CoverCandidate } from '@/lib/video/cover'
import type { VideoAsset } from '@/lib/video/types'
import TranslationNote from './translation-note'

export default function PosterCoverEditor({ id, language, value, assets, candidates, url, disabled, canRender, onChange, onPreview, onRender }: {
  id: string; language: string; value: PosterCover; assets: VideoAsset[]; candidates: CoverCandidate[]; url?: string
  disabled: boolean; canRender: boolean; onChange: (value: PosterCover) => void; onPreview: (value: PosterCover) => void; onRender: () => void
}) {
  const change = (patch: Partial<PosterCover>) => onChange({ ...value, ...patch, batch: 0 })
  const selected = assets.find(a => a.key === value.source_key)
  return <section className="mp-panel"><h2>主题封面与动态片头</h2>
    <p>每个主题单独生成海报封面：素材画面打底，大标题突出。自动生成时会一并完成；也可在这里先做封面预览。</p>
    <div className="mp-cover-layout"><div>
      <label>封面大标题<input className="input" disabled={disabled} value={value.title} maxLength={40} placeholder="留空时由自动编排生成" onChange={e => change({ title: e.target.value })} /></label>
      <label>简短副标题（可留空）<input className="input" disabled={disabled} value={value.subtitle} maxLength={50} onChange={e => change({ subtitle: e.target.value })} /></label>
      {!language.startsWith('zh') && !!value.title && <TranslationNote id={id} texts={[value.title, value.subtitle]} labels={['封面标题', '封面副标题']} />}
      <label>封面背景<select className="input" disabled={disabled} value={value.source_key} onChange={e => change({ source_key: e.target.value, start: 0 })}><option value="">自动选择</option>{assets.map(a => <option key={a.key} value={a.key}>{a.name}</option>)}</select></label>
      <div className="mp-row"><label>取景时间（秒）<input className="input" type="number" min={0} max={selected?.duration ? Math.max(0, selected.duration - .1) : 36000} step={0.1} disabled={disabled || selected?.type.startsWith('image/')} value={value.start} onChange={e => change({ start: Number(e.target.value) })} /></label>
        <label>文字位置<select className="input" disabled={disabled} value={value.position} onChange={e => change({ position: e.target.value as PosterCover['position'] })}><option value="top">偏上，露出主体</option><option value="center">中部，突出主题</option></select></label>
        <label>画面裁切<select className="input" disabled={disabled} value={value.focus} onChange={e => change({ focus: e.target.value as PosterCover['focus'] })}><option value="center">居中</option><option value="left">靠左</option><option value="right">靠右</option></select></label></div>
    </div>{url && <a href={url} target="_blank" rel="noreferrer"><img className="mp-cover-main" src={url} alt="最近生成的主题封面预览" /></a>}</div>
    <div className="mp-cover-candidates">{candidates.map((c, i) => <button className={`mp-cover-choice ${c.options.source_key === value.source_key && c.options.start === value.start ? 'selected' : ''}`} key={c.key} disabled={disabled} onClick={() => onChange({ ...value, source_key: c.options.source_key, start: c.options.start, batch: 0 })}><img src={c.url} alt={`封面候选 ${i + 1}`} /><span>取景 {i + 1} · {c.options.start.toFixed(1)} 秒</span></button>)}</div>
    <div className="mp-actions"><button className="btn" disabled={disabled || !assets.length || !value.title.trim()} onClick={() => onPreview({ ...value, batch: 0 })}>仅预览封面</button><button className="btn" disabled={disabled || !assets.length || !value.title.trim()} onClick={() => onPreview({ ...value, batch: value.batch + 1 })}>换一批取景</button>{url && <a className="btn" href={url} download="主题封面.jpg" target="_blank" rel="noreferrer">下载已生成封面</a>}<button className="btn btn-primary" disabled={disabled || !canRender} onClick={onRender}>同步封面并合成 30 秒视频</button></div>
    <p>预览显示最近生成的版本，改字或选择候选后需重新预览。封面沿用上方海报风格；开头 2 秒为同款动态画面，总长仍为 30 秒。开启封底时：2 秒片头 + 25 秒内容 + 3 秒封底。</p>
    <small>平台会按自己的版位裁切或选帧。Instagram 使用影片首帧；YouTube 传递独立封面，频道需具备自定义缩略图权限；TikTok 当前连接未开放独立封面设置，以同款首帧作为默认画面。最终展示以平台为准。</small>
  </section>
}
