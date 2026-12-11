'use client'
import { useState } from 'react'
import { FONT_OPTIONS, type FontScheme } from '@/lib/font-options'
import type { StoryEditorSettings } from '@/lib/story-editor'

const COLORS=['#ffffff','#f5e6c8','#e6c98a','#15201f','#000000','#ef4444','#f97316','#f59e0b','#facc15','#84cc16','#22c55e','#14b8a6','#06b6d4','#38bdf8','#3b82f6','#6366f1','#8b5cf6','#a855f7','#ec4899','#f472b6','#be123c','#78350f','#64748b','#d1d5db']
type Target='title'|'subtitle'|'bullets'
const KEYS: Record<Target,{font:keyof StoryEditorSettings;size:keyof StoryEditorSettings;color:keyof StoryEditorSettings;opacity:keyof StoryEditorSettings;x:keyof StoryEditorSettings;y:keyof StoryEditorSettings;lineHeight:keyof StoryEditorSettings}>={
 title:{font:'font',size:'size',color:'color',opacity:'opacity',x:'x',y:'y',lineHeight:'lineHeight'},
 subtitle:{font:'subtitleFont',size:'subtitleSize',color:'subtitleColor',opacity:'subtitleOpacity',x:'subtitleX',y:'subtitleY',lineHeight:'subtitleLineHeight'},
 bullets:{font:'bulletsFont',size:'bulletsSize',color:'bulletsColor',opacity:'bulletsOpacity',x:'bulletsX',y:'bulletsY',lineHeight:'bulletsLineHeight'},
}
function Slider({label,value,min,max,step=1,suffix='',change}:{label:string;value:number;min:number;max:number;step?:number;suffix?:string;change:(v:number)=>void}){
 return <label className="story-slider"><span>{label}<b>{Number(value.toFixed(2))}{suffix}</b></span><div><input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={e=>change(Number(e.target.value))}/><input aria-label={`${label}数值`} className="input" type="number" min={min} max={max} step={step} value={Number(value.toFixed(2))} onChange={e=>{if(e.target.value!=='')change(Math.min(max,Math.max(min,Number(e.target.value))))}}/></div></label>
}
export default function StoryTextControls({settings:e,edit,canvas}:{settings:StoryEditorSettings;edit:(p:Partial<StoryEditorSettings>)=>void;canvas:{width:number;height:number}}){
 const [target,setTarget]=useState<Target>('title'),keys=KEYS[target]
 const patch=(key:keyof typeof keys,value:unknown)=>edit({[keys[key]]:value})
 const font=e[keys.font] as FontScheme|undefined,color=(e[keys.color] as string)||e.color||'#ffffff'
 const x=(e[keys.x] as number|undefined)??7,y=(e[keys.y] as number|undefined)??(target==='title'?e.position==='center'?34:e.position==='bottom'?62:17:target==='subtitle'?48:72)
 const size=(e[keys.size] as number|undefined)??1,opacity=(e[keys.opacity] as number|undefined)??1
 const nudge=(dx:number,dy:number)=>edit({[keys.x]:Math.max(0,Math.min(80,x+dx*100/canvas.width)),[keys.y]:Math.max(0,Math.min(90,y+dy*100/canvas.height))})
 return <div className="story-type-controls">
  <div className="story-layer-tabs" role="group" aria-label="编辑哪组文字">{([['title','标题'],['subtitle','副标题'],['bullets','页内要点']] as [Target,string][]).map(([key,label])=><button type="button" className="btn btn-sm" aria-pressed={target===key} key={key} onClick={()=>setTarget(key)}>{label}</button>)}</div>
  <label>字体<select className="input" aria-label="文字字体" value={font||''} onChange={event=>patch('font',event.target.value||undefined)}><option value="">沿用默认</option>{FONT_OPTIONS.map(f=><option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
  <p className="mute small">{FONT_OPTIONS.find(f=>f.key===font)?.hint||'按本套版式显示字体。可独立设置标题、副标题和要点。'}</p>
  <Slider label="文字大小" value={size*100} min={target==='title'?40:50} max={target==='title'?160:200} suffix="%" change={v=>patch('size',v/100)}/>
  <label>文字颜色<div className="story-color-input"><input aria-label="自定义文字颜色" type="color" value={color} onChange={event=>patch('color',event.target.value)}/><input aria-label="文字颜色代码" className="input" key={`${target}-${color}`} defaultValue={color} maxLength={7} placeholder="#FFFFFF" onBlur={event=>{if(/^#[0-9a-f]{6}$/i.test(event.target.value))patch('color',event.target.value);else event.target.value=color}}/><button className="btn btn-sm" onClick={()=>patch('color',undefined)}>自动</button></div></label>
  <div className="story-swatches" role="group" aria-label="常用文字颜色">{COLORS.map(c=><button key={c} aria-label={`使用颜色 ${c}`} aria-pressed={color===c} title={c} style={{background:c}} onClick={()=>patch('color',c)}/>)}</div>
  <Slider label="文字不透明度" value={opacity*100} min={0} max={100} suffix="%" change={v=>patch('opacity',v/100)}/>
  <details className="story-type-section" open><summary>位置与对齐</summary>
    {target==='title'&&<div className="story-options"><label>快速位置<select aria-label="文字位置" className="input" value={e.position??'top'} onChange={event=>edit({position:event.target.value as StoryEditorSettings['position'],x:undefined,y:undefined})}><option value="top">上方</option><option value="center">中间</option><option value="bottom">下方</option></select></label><label>对齐<select aria-label="对齐" className="input" value={e.align??'center'} onChange={event=>edit({align:event.target.value as StoryEditorSettings['align']})}><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></label></div>}
    <Slider label="横向位置" value={x} min={0} max={80} step={.1} suffix="%" change={v=>patch('x',v)}/>
    <Slider label="纵向位置" value={y} min={0} max={90} step={.1} suffix="%" change={v=>patch('y',v)}/>
    <div className="story-nudge"><span className="mute small">微调 1 像素</span><button className="btn btn-sm" aria-label="文字左移一像素" onClick={()=>nudge(-1,0)}>←</button><button className="btn btn-sm" aria-label="文字上移一像素" onClick={()=>nudge(0,-1)}>↑</button><button className="btn btn-sm" aria-label="文字下移一像素" onClick={()=>nudge(0,1)}>↓</button><button className="btn btn-sm" aria-label="文字右移一像素" onClick={()=>nudge(1,0)}>→</button></div>
    <p className="mute small">坐标相对整张图，当前约 {Math.round(x*canvas.width/100)} × {Math.round(y*canvas.height/100)} 像素。标题位置会带动未单独定位的副标题。</p>
    {target==='title'&&<Slider label="文字区域宽度" value={e.textWidth??86} min={20} max={100} suffix="%" change={v=>edit({textWidth:v})}/>}
  </details>
  <details className="story-type-section"><summary>间距与阅读效果</summary>
    <Slider label="行距" value={(e[keys.lineHeight] as number|undefined)??(target==='title'?1.15:1.6)} min={target==='title'?.9:1} max={target==='title'?2:2.5} step={.05} change={v=>patch('lineHeight',v)}/>
    {target==='title'&&<><Slider label="标题字距" value={e.letterSpacing??0} min={-2} max={20} suffix="px" step={.5} change={v=>edit({letterSpacing:v})}/><label>文字阴影<select className="input" aria-label="文字阴影" value={e.shadow??''} onChange={event=>edit({shadow:event.target.value as StoryEditorSettings['shadow']})}><option value="">自动</option><option value="none">无阴影</option><option value="soft">柔和</option><option value="strong">明显</option></select></label><Slider label="文字底色不透明度" value={(e.shadeOpacity??.6)*100} min={0} max={100} suffix="%" change={v=>edit({shadeOpacity:v/100})}/></>}
  </details>
  <button className="btn btn-sm" onClick={()=>{const reset=Object.fromEntries(Object.values(keys).map(k=>[k,undefined]));edit({...reset,...(target==='title'?{textWidth:undefined,letterSpacing:undefined,shadow:undefined,lineHeight:undefined,shadeOpacity:undefined,align:undefined,position:undefined}:{})})}}>恢复这组文字的默认样式</button>
 </div>
}
