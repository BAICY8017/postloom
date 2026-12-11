'use client'
import { useState } from 'react'
export default function VideoEndcard({ url, canEdit, onSaved }: { url?: string | null; canEdit: boolean; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  return <section style={{ background: 'white', border: '1px solid var(--line)', borderRadius: 12, padding: 20, margin: '18px 0' }}>
    <h2 style={{ fontSize: 17 }}>视频默认封底</h2>
    <p className="mute">上传一次，以后每条海报视频都可以勾选调用。默认关闭；启用后占最后 3 秒，总时长仍为 30 秒。建议上传 1080 × 1920 的 PNG / JPG / WebP，最多 10MB。非竖版完整保留并加边，不会裁字。</p>
    <p className="mute">这是做好的整张封底，图片内已有文字或二维码会原样保留，不自动翻译。请准备适合发布语言的版本，或在视频编辑器里另选封底图片。</p>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {url ? <img src={url} alt="当前视频默认封底" style={{ width: 160, aspectRatio: '9/16', objectFit: 'contain', background: '#102f2d', display: 'block', marginBottom: 12 }} /> : <p>尚未上传视频封底。</p>}
    {canEdit && <label className="btn"><input hidden disabled={busy} type="file" accept="image/png,image/jpeg,image/webp" onChange={async e => {
      const file = e.target.files?.[0]; e.target.value = ''; if (!file) return
      setBusy(true); setMessage('')
      try {
        const body = new FormData(); body.append('slot', 'video_endcard'); body.append('file', file)
        const response = await fetch('/api/brand/logo', { method: 'POST', body }), data = await response.json()
        if (!response.ok) throw new Error(data.error || '上传失败')
        await onSaved(); setMessage('封底已保存。已有成片不会改变，在编辑器调用并重新合成后生效。')
      } catch (e) { setMessage(e instanceof Error ? e.message : '上传失败') } finally { setBusy(false) }
    }} />{busy ? '正在上传…' : url ? '更换默认封底' : '上传默认封底'}</label>}
    {message && <p role="status">{message}</p>}
  </section>
}
