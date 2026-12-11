'use client'
import { useState } from 'react'
export default function TranslationNote({ id, texts, labels }: { id: string; texts: string[]; labels: string[] }) {
  const [result, setResult] = useState<{ source: string; translations: string[] } | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [open, setOpen] = useState(false)
  const source = JSON.stringify(texts), valid = result?.source === source
  async function translate() {
    if (valid) { setOpen(!open); return }
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/content/${id}/video-translation`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texts }) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setResult({ source, translations: data.translations }); setOpen(true)
    } catch (e) { setError(e instanceof Error ? e.message : '翻译失败') }
    finally { setBusy(false) }
  }
  return <div className="mp-translation"><button className="btn btn-sm" disabled={busy || !texts.some((t) => t.trim())} onClick={() => void translate()}>{busy ? '正在翻译…' : valid && open ? '收起中文对照' : '中 · 查看中文对照'}</button>
    {!valid && result && <small>原文已修改，请更新中文对照。</small>}{error && <p role="alert">{error}</p>}
    {valid && open && <div><small>仅供理解，不写入画面或发布正文；AI 翻译请核对。</small>{result.translations.map((t, i) => t && <p key={i}><b>{labels[i]}：</b>{t}</p>)}</div>}
  </div>
}
