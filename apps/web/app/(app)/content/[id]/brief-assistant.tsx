'use client'

import { useState } from 'react'

interface Suggestion { intent: string; brief: string; reply: string; questions: string[] }
export default function BriefAssistant({ id, title, intent, brief, adopt }: {
  id: string; title: string; intent: string; brief: string; adopt: (intent: string, brief: string) => void
}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null), [request, setRequest] = useState('')
  const [history, setHistory] = useState<{ role: string; text: string }[]>([])
  async function ask() {
    setOpen(true); setBusy(true); setError('')
    try {
      const r = await fetch(`/api/content/${id}/brief-assistant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, intent, brief, request, history }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? '起草失败，请重试')
      setSuggestion(j); setHistory(xs => [...xs, { role: 'user', text: request || '帮我起草' }, { role: 'assistant', text: JSON.stringify(j) }].slice(-6)); setRequest('')
    } catch (err) { setError(err instanceof Error ? err.message : '请求失败，请重试') }
    finally { setBusy(false) }
  }
  return <div className="brief-assistant">
    <button type="button" className="btn" disabled={busy || (!title.trim() && !intent.trim() && !brief.trim())} onClick={() => void ask()}>{busy ? 'AI 正在起草…' : '让 AI 帮我写内容要点'}</button>
    {open && <>
      {error && <div role="alert" className="alert alert-danger">{error}</div>}
      {suggestion && <div className="brief-suggestion"><b>建议宣传方向</b><p>{suggestion.intent}</p><b>内容要点草稿</b><p style={{ whiteSpace: 'pre-wrap' }}>{suggestion.brief}</p>{suggestion.questions.length > 0 && <><b>还需要你确认</b><ul>{suggestion.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></>}<p className="mute">{suggestion.reply}</p><button type="button" className="btn btn-primary" disabled={busy} onClick={() => adopt(suggestion.intent, suggestion.brief)}>采用这份草稿</button></div>}
      {history.length > 0 && <details><summary>查看修改对话</summary>{history.map((m, i) => <p key={i} className="small mute">{m.role === 'user' ? '我：' : 'AI：'}{m.role === 'assistant' ? JSON.parse(m.text).reply : m.text}</p>)}</details>}
      <label>继续告诉 AI 怎么改<textarea aria-label="给 AI 的修改要求" className="input" rows={2} value={request} disabled={busy} onChange={e => setRequest(e.target.value)} placeholder="例如：改为面向亲子家庭，减少广告感，写得更简短" /></label>
      <div className="story-toolbar"><button type="button" className="btn" disabled={busy || !request.trim()} onClick={() => void ask()}>发送修改要求</button><button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>收起</button></div>
      <p className="small mute">AI 建议先预览再采用。未确认的价格、日期和服务承诺不会作为已知事实写入。</p>
    </>}
  </div>
}
