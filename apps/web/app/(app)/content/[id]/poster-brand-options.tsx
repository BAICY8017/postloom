'use client'
import { useState } from 'react'
import Link from 'next/link'
import type { PosterOptions } from '@/lib/video/options'
export interface VideoBrand {
  name: string; slogan: string; contact_url: string; endcard_url?: string | null
  blocks: { id: string; label: string; content: string }[]
  endcards?: { id: string; title: string; description: string; url: string; thumbnail_url: string }[]
}
export default function PosterBrandOptions({ value, brand, disabled, onChange, savedEndcardUrl, remembered = false, onRemember }: {
  value: PosterOptions; brand?: VideoBrand; disabled: boolean; onChange: (value: PosterOptions) => void; savedEndcardUrl?: string | null
  remembered?: boolean; onRemember?: () => Promise<boolean>
}) {
  const [open, setOpen] = useState(!remembered && !value.company_name && !value.slogan && !value.contact && !value.block_ids.length && value.endcard === 'off')
  const [images, setImages] = useState<{ id: string; title: string; url: string }[] | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const change = (patch: Partial<PosterOptions>) => onChange({ ...value, ...patch })
  const selectedPreset = brand?.endcards?.find(item => item.id === value.endcard_preset_id)
  const endcardPreview = value.endcard === 'preset' ? selectedPreset?.url : value.endcard === 'brand' ? brand?.endcard_url : images?.find(i => i.id === value.endcard_material_id)?.url || savedEndcardUrl
  const selectedCount = Number(value.company_name) + Number(value.slogan) + Number(value.contact) + (brand?.blocks || []).filter(b => value.block_ids.includes(b.id)).length
  const basics = [
    { key: 'company_name' as const, title: '公司名称', content: brand?.name || '未填写', unavailable: false },
    { key: 'slogan' as const, title: '品牌宣传语', content: brand?.slogan || '请先在品牌设置填写', unavailable: !brand?.slogan },
    { key: 'contact' as const, title: '联系链接', content: brand?.contact_url || '请先在品牌设置填写', unavailable: !brand?.contact_url },
  ]
  return <section className="mp-panel mp-brand-settings"><div className="mp-row mp-settings-summary"><div><h2>公司宣传与封底</h2><small>正文 {selectedCount} 项 · {value.endcard === 'off' ? '不加封底' : selectedPreset?.title || '已选封底'}{remembered ? ' · 已记住常用选择' : ''}</small></div><button className="btn btn-sm" type="button" onClick={() => setOpen(!open)}>{open ? '收起' : '修改设置'}</button></div>
    {open && <>
    <p>正文介绍公司，画面专注内容。需要展示联系方式时，再开启片尾封底。</p>
    <div className="mp-actions"><Link href="/copy-blocks" target="_blank">管理公司文案资料 ↗</Link><Link href="/brand" target="_blank">设置联系链接与默认封底 ↗</Link></div>
    <div className="mp-brand-heading"><div><h3>发布正文</h3><span>已选 {selectedCount} 项 · 只用于正文，不叠在主画面上</span></div>
      <button type="button" className="btn" disabled={disabled} onClick={() => change({ block_ids: [], company_name: false, slogan: false, contact: false, note: '' })}>清空选择与补充</button></div>
    <fieldset disabled={disabled} className="mp-brand-checks"><legend>本次正文可使用</legend>
      {basics.map(b => <div key={b.key} className={`mp-brand-card${value[b.key] ? ' is-selected' : ''}${b.unavailable ? ' is-unavailable' : ''}`}>
        <label><input type="checkbox" checked={value[b.key]} disabled={disabled || b.unavailable} onChange={e => change({ [b.key]: e.target.checked })} /><span><strong>{b.title}</strong><span className="mp-brand-excerpt">{b.content}</span></span></label>
      </div>)}
      {(brand?.blocks || []).map(b => <div key={b.id} className={`mp-brand-card${value.block_ids.includes(b.id) ? ' is-selected' : ''}`}>
        <label><input type="checkbox" checked={value.block_ids.includes(b.id)} onChange={e => change({ block_ids: e.target.checked ? [...value.block_ids, b.id] : value.block_ids.filter(id => id !== b.id) })} /><span><strong>{b.label}</strong><span className="mp-brand-excerpt">{b.content}</span></span></label>
        <details><summary>查看完整内容</summary><p>{b.content}</p></details>
      </div>)}
    </fieldset>
    <label>本次宣传重点（可不填）<textarea disabled={disabled} className="input" rows={3} maxLength={1500} value={value.note} onChange={e => change({ note: e.target.value })} placeholder="例如：本次主要介绍新推出的服务。只写真实服务，不必重复粘贴公司资料。" /></label>
    <p className="mp-brand-hint">全部不选且不填宣传重点，就是纯内容分享。修改后重新生成或合成会更新正文，请再次核对。</p>
    <div className="mp-brand-divider"><h3>影片封底</h3><span>可选 · 最后 3 秒展示公司信息</span></div>
    <label>视频封底<select disabled={disabled} className="input" value={value.endcard} onChange={e => change({ endcard: e.target.value as PosterOptions['endcard'], ...(e.target.value === 'preset' && !selectedPreset ? { endcard_preset_id: brand?.endcards?.[0]?.id || '' } : {}) })}><option value="off">不加封底（默认）</option>{!!brand?.endcards?.length && <option value="preset">选择内置封底</option>}<option value="brand">调用设置里的视频默认封底</option><option value="material">从素材库选择另一张封底</option></select></label>
    {!!brand?.endcards?.length && <>
      <p className="mp-brand-hint">内置封底 · 点击缩图选用。图内文字已排好，不会自动翻译，请核对语言和联系方式。</p>
      <fieldset disabled={disabled} className="mp-endcard-gallery"><legend>选择封底</legend>{brand.endcards.map(item => <div className={`mp-endcard-option${value.endcard === 'preset' && value.endcard_preset_id === item.id ? ' is-selected' : ''}`} key={item.id}>
        <label><input type="radio" name="video-endcard" checked={value.endcard === 'preset' && value.endcard_preset_id === item.id} onChange={() => change({ endcard: 'preset', endcard_preset_id: item.id })} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.thumbnail_url} alt={`${item.title}封底`} loading="lazy" /><strong>{item.title}{value.endcard === 'preset' && value.endcard_preset_id === item.id ? ' · 已选' : ''}</strong><span>{item.description}</span>
        </label><a href={item.url} target="_blank" rel="noreferrer">查看大图 ↗</a>
      </div>)}</fieldset>
      <p className="mp-brand-hint">{value.endcard === 'preset' ? `本次封底：${selectedPreset?.title || '请选择样式'}。保存后重新合成生效。` : '当前未使用此系列；选择任一缩图即可开启。'}</p>
    </>}
    {value.endcard !== 'off' && <><p>最后 3 秒显示封底；前面为 2 秒主题片头和 25 秒内容，总长仍为 30 秒。图片内已有文字和二维码原样保留，不自动翻译，请检查语言。</p>
      {value.endcard === 'brand' && !brand?.endcard_url && <p className="alert alert-warn">尚未上传默认封底，请先到品牌设置上传。</p>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {value.endcard !== 'preset' && endcardPreview && <img alt="所选视频封底" src={endcardPreview} style={{ width: 110, maxHeight: 196, objectFit: 'contain', display: 'block', margin: '12px 0' }} />}
      {value.endcard === 'material' && <><button disabled={disabled || busy} className="btn" onClick={async () => {
        setBusy(true); setError('')
        try { const r = await fetch('/api/materials?kind=image&usable=true&limit=200'), d = await r.json(); if (!r.ok) throw new Error(d.error); setImages(d.materials || []) }
        catch (e) { setError(e instanceof Error ? e.message : '读取失败') } finally { setBusy(false) }
      }}>{busy ? '正在读取…' : '打开封底图片库'}</button>{images && <label>选择封底图片<select disabled={disabled} className="input" value={value.endcard_material_id} onChange={e => change({ endcard_material_id: e.target.value })}><option value="">请选择一张图片</option>{images.map(i => <option value={i.id} key={i.id}>{i.title}</option>)}</select></label>}</>}
      {error && <p role="alert">{error}</p>}
    </>}
    <div className="mp-brand-divider"><h3>镜头衔接</h3><span>多段素材之间的切换效果</span></div>
    <label>镜头转场<select disabled={disabled} className="input" value={value.transition} onChange={e => change({ transition: e.target.value as PosterOptions['transition'] })}><option value="none">无转场 · 直接切换</option><option value="soft">柔和 · 淡化与溶解（推荐）</option><option value="lively">活泼 · 淡化与方向擦除</option></select></label>
    <p>仅在切换不同素材时安排 0.4 秒转场；同一素材连续取片不强加效果。方案保存后，改文字不会随机改变转场。</p>
    <button className="btn" disabled={disabled || value.transition === 'none'} onClick={() => change({ transition_seed: value.transition_seed + 1 })}>换一组转场</button>
    <small style={{ marginLeft: 10 }}>转场方案 {value.transition_seed}</small>
    {onRemember && <div className="mp-actions"><button type="button" className="btn btn-primary" disabled={disabled} onClick={async () => { if (await onRemember()) setOpen(false) }}>保存为常用并收起</button><span className="mute">新建视频自动沿用；本次宣传重点不带到下一条。</span></div>}
    </>}
  </section>
}
