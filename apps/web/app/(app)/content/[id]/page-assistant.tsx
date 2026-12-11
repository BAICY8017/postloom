'use client'
import { useEffect, useState } from 'react'
import type { StoryPage } from './story-page-editor'
export interface PageProposal { title: string; subtitle: string; bullets: string[]; prompt: string; correction: string; changeBackground: boolean; reply: string }
export default function PageAssistant({ contentId, page, disabled, apply }: { contentId: string; page: StoryPage; disabled: boolean; apply: (p: PageProposal) => void }) {
  const [request, setRequest] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    setSeconds(0)
    if (!busy) return
    const start = Date.now(), timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy])
  const [proposal, setProposal] = useState<PageProposal | null>(null)
  const [history, setHistory] = useState<{ role: string; text: string }[]>([])
  async function ask() {
    setBusy(true); setError('')
    try {
      const r = await fetch(`/api/content/${contentId}/page-assistant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page_id: page.id, request, history, page: { title: page.title, subtitle: page.subtitle, bullets: page.bullets, prompt: page.prompt } }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !['title', 'subtitle', 'prompt', 'correction', 'reply'].every(key => typeof j[key] === 'string') || !Array.isArray(j.bullets) || !j.bullets.every((value: unknown) => typeof value === 'string') || typeof j.changeBackground !== 'boolean') throw new Error('修改建议未完成')
      setProposal(j); setHistory(xs => [...xs, { role: 'user', text: request }, { role: 'assistant', text: JSON.stringify(j) }].slice(-6)); setRequest('')
    } catch { setError('修改建议暂时未完成，请重试；现有成品未改变。') }
    finally { setBusy(false) }
  }
  return <section className="brief-assistant"><b>告诉 AI 这一页怎么改</b>
    {history.map((m, i) => <p className="story-chat-line" key={i}>{m.role === 'user' ? `我：${m.text}` : `AI：${JSON.parse(m.text).reply}`}</p>)}
    <textarea aria-label="本页对话修改要求" className="input" rows={3} value={request} disabled={disabled || busy} onChange={e => setRequest(e.target.value)} placeholder="例如：标题太长，缩短一些。或：人物放右边，天空留出标题空间。" />
    <button className="btn" disabled={disabled || busy || !request.trim()} onClick={() => void ask()}>{busy ? '正在整理修改建议…' : '发送修改要求'}</button>
    {busy && <p role="status">正在整理建议，已等待 {seconds} 秒。完成后先供你审核，不会直接改图。</p>}
    {error && <p role="alert">{error}</p>}
    {proposal && <div className="brief-suggestion"><b>{proposal.changeBackground ? '重新生成背景和排版' : '保留底图，只更新文字'}</b><p>{proposal.title}</p><p>{proposal.subtitle}</p><p>{proposal.bullets.join(' · ')}</p>{proposal.changeBackground && <p>{proposal.correction}</p>}<button className="btn btn-primary" disabled={disabled || busy} onClick={() => { apply(proposal); setProposal(null) }}>{proposal.changeBackground ? '采用建议，核对新背景' : '采用建议，核对文字'}</button></div>}
  </section>
}
