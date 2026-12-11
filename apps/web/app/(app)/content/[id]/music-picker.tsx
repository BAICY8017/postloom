'use client'
import { useState } from 'react'
interface Track { id: string; title: string; note: string; preview: string; credit: string }
export default function MusicPicker({ disabled, onChoose, onBusyChange }: { disabled: boolean; onChoose: (id: string) => Promise<unknown>; onBusyChange: (busy: boolean) => void }) {
  const [tracks, setTracks] = useState<Track[] | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState('')
  async function open() {
    setBusy('list'); setError('')
    try { const res = await fetch('/api/video-music'), data = await res.json(); if (!res.ok) throw new Error(data.error); setTracks(data.tracks) }
    catch (e) { setError(e instanceof Error ? e.message : '读取失败') } finally { setBusy('') }
  }
  async function choose(id: string) {
    setBusy(id); setError(''); onBusyChange(true)
    try {
      const res = await fetch('/api/video-music', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track_id: id }) }), data = await res.json()
      if (!res.ok) throw new Error(data.error)
      await onChoose(data.id)
    } catch (e) { setError(e instanceof Error ? e.message : '配乐选择失败') } finally { setBusy(''); onBusyChange(false) }
  }
  return <div><button className="btn" disabled={disabled || !!busy} onClick={() => tracks ? setTracks(null) : void open()}>{tracks ? '收起推荐配乐' : '选择推荐配乐'}</button>
    {error && <p role="alert">{error}</p>}{tracks && <><p>推荐曲目均来自作者官网，按 CC BY 4.0 使用。系统自动在正文保留作者、来源、授权和剪辑说明；请勿删除署名。平台仍可能触发版权核验。</p><div className="mp-music-list">{tracks.map((t) => <div key={t.id}><b>{t.title}</b><p>{t.note}</p><audio controls preload="none" src={t.preview} /><button className="btn" disabled={disabled || !!busy} onClick={() => void choose(t.id)}>{busy === t.id ? '正在入库…' : '入库并用作配乐'}</button><details><summary>授权与署名</summary><p>{t.credit}</p></details></div>)}</div></>}
  </div>
}
