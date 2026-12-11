'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import './manual-content.css'
import { supportsContentLanguage } from '@/lib/content-language'

type Picture = { key: string; url: string }
type Account = { id: string; name: string; language: string; spec_id: string }

export default function ManualContent() {
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [language, setLanguage] = useState('zh-TW')
  const [pictures, setPictures] = useState<Picture[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [platforms, setPlatforms] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('读取中…')
  const [message, setMessage] = useState('')
  const [locked, setLocked] = useState(false)
  const [saved, setSaved] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    const existing = new URLSearchParams(window.location.search).get('id')
    const contentId = existing || crypto.randomUUID()
    setId(contentId)
    async function load() {
      try {
        const response = await fetch(existing ? `/api/content/${existing}` : '/api/accounts')
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || '读取失败')
        setAccounts((result.accounts || []).filter((a: Account & { enabled?: boolean }) => a.enabled !== false))
        if (existing) {
          if (result.item.gen_mode !== 'manual') throw new Error('请选择手动图文内容')
          setTitle(result.item.title); setCaption(result.item.master_caption || '')
          setSelected(result.item.account_ids || []); setLocked(result.item.publish_locked); setSaved(true)
          const render = result.renders?.[0]
          setLanguage(result.item.source_language || render?.language || 'zh-TW')
          setPictures((render?.image_keys || []).map((key: string, i: number) => ({ key, url: render.urls?.[i] || '' })))
        }
        setPlatforms(Object.fromEntries((result.specs || []).map((s: { id: string; platform: string }) => [s.id, s.platform])))
      } catch (error) { setMessage(error instanceof Error ? error.message : '读取失败'); setLocked(true) }
      finally { setBusy('') }
    }
    void load()
  }, [])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  async function upload(files: FileList | null) {
    if (!files?.length) return
    if (pictures.length + files.length > 10) { setMessage('每条内容最多10张图片'); return }
    setBusy('正在上传图片…'); setMessage('')
    try {
      for (const file of Array.from(files)) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024) throw new Error(`${file.name}：请选择15MB以内的 JPG、PNG 或 WebP`)
        const response = await fetch(`/api/content/manual?id=${id}`, { method: 'PUT', body: file })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || '上传失败')
        setPictures(current => [...current, { key: result.key, url: URL.createObjectURL(file) }]); setDirty(true)
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '上传失败') }
    finally { setBusy('') }
  }

  async function save(prepare: boolean) {
    setBusy('正在保存…'); setMessage('')
    try {
      const response = await fetch('/api/content/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, title, caption, language, accounts: selected, keys: pictures.map(p => p.key) }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || '保存失败')
      setSaved(true); setDirty(false); window.history.replaceState(null, '', `/content/manual?id=${id}`)
      if (prepare) {
        const publication = await fetch('/api/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content_id: id }) })
        const outcome = await publication.json()
        if (!publication.ok) throw new Error(outcome.error || '建立发布任务失败，内容已保存，可以重试')
        setLocked(true); setMessage('已建立待发布任务，请到发布中心核对各平台正文并选择发布或排期。')
      } else setMessage('已保存，可稍后继续编辑或建立发布任务。')
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败') }
    finally { setBusy('') }
  }

  const disabled = !!busy || locked
  const ready = !!pictures.length && !!selected.length && !!title.trim() && !!caption.trim()
  const platformNames: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', x: 'X', tiktok: 'TikTok', youtube: 'YouTube', xiaohongshu: '小红书' }
  const languageNames: Record<string, string> = { 'zh-TW': '繁体中文', 'zh-CN': '简体中文', en: '英文', ja: '日文' }
  function movePicture(index: number, direction: number) {
    setPictures(current => {
      const next = [...current]
      const target = index + direction
      if (target < 0 || target >= next.length) return current
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    setDirty(true)
  }

  return <div className="manual-content">
    <header className="manual-header">
      <div><Link className="manual-back" href="/content">← 内容与成品</Link><h1>手动图文</h1><p>上传成品图片、填写文案，统一安排各平台发布。</p></div>
      <Link className="btn" href="/publish">查看发布任务</Link>
    </header>
    {message && <div role="status" className="alert alert-info manual-notice">{message}</div>}
    {locked && saved && <div className="alert alert-info manual-notice">已建立发布任务，内容已锁定。<Link href={`/publish?content_id=${id}`}>查看这条内容的发布任务 →</Link></div>}
    <div className="manual-layout">
      <fieldset disabled={disabled} className="manual-main">
        <legend className="manual-sr-only">图片与文案</legend>
        <section className="manual-panel">
          <label className="label" htmlFor="manual-title">内容标题</label>
          <input className="input" id="manual-title" value={title} maxLength={200} onChange={e => { setTitle(e.target.value); setDirty(true) }} placeholder="便于查找，也用于视频平台的发布标题" />
          <div className="manual-language"><label className="label" htmlFor="manual-language">本次内容语言</label>
            <select className="select" id="manual-language" value={language} onChange={e => {
              const value = e.target.value; setLanguage(value)
              setSelected(current => current.filter(id => { const account = accounts.find(a => a.id === id); return account && supportsContentLanguage(platforms[account.spec_id], value, account.language) }))
              setDirty(true)
            }}><option value="zh-TW">繁体中文</option><option value="en">英文</option><option value="zh-CN">简体中文</option><option value="ja">日文</option></select>
            <p className="manual-help">同一账号可以分别发布繁中稿和英文稿，图片与正文以本次选择的语言交付。</p>
          </div>
        </section>
        <section className="manual-panel">
          <div className="manual-panel-heading"><div><h2>发布图片 <span>{pictures.length} / 10</span></h2><p>按下方顺序发布，第一张是封面。</p></div>
            {!!pictures.length && <label className={`btn manual-upload-button ${disabled ? 'is-disabled' : ''}`}>添加图片<input hidden aria-label="添加成品图片" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={disabled} onChange={e => { void upload(e.target.files); e.target.value = '' }} /></label>}
          </div>
          {!pictures.length ? <label className={`manual-upload-zone ${disabled ? 'is-disabled' : ''}`}>
            <span className="manual-upload-icon" aria-hidden="true">＋</span><strong>选择图片</strong><span>JPG、PNG、WebP · 每张最多 15MB</span>
            <input hidden aria-label="上传成品图片" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={disabled} onChange={e => { void upload(e.target.files); e.target.value = '' }} />
          </label> : <div className="manual-images">{pictures.map((picture, index) => <article className="manual-image" key={picture.key}>
            <div className="manual-image-preview"><img src={picture.url} alt={`第${index + 1}张发布图片`} /><span>{index === 0 ? '封面' : index + 1}</span></div>
            <div className="manual-image-tools">
              <button type="button" aria-label={`第${index + 1}张前移`} disabled={disabled || index === 0} onClick={() => movePicture(index, -1)}>←</button>
              <button type="button" aria-label={`第${index + 1}张后移`} disabled={disabled || index === pictures.length - 1} onClick={() => movePicture(index, 1)}>→</button>
              <button type="button" className="manual-remove" aria-label={`移除第${index + 1}张`} onClick={() => { setPictures(current => current.filter(x => x.key !== picture.key)); setDirty(true) }}>移除</button>
            </div>
          </article>)}</div>}
          <p className="manual-help">请使用自有或已获授权的图片。选择 X 时，每条最多 4 张。</p>
        </section>
        <section className="manual-panel">
          <div className="manual-panel-heading"><label htmlFor="manual-caption"><h2>发布文案</h2></label><span className="manual-count">{caption.length.toLocaleString()} 字符</span></div>
          <textarea className="textarea" id="manual-caption" rows={10} value={caption} maxLength={20000} placeholder="粘贴已写好的正文和 #标签…" onChange={e => { setCaption(e.target.value); setDirty(true) }} />
          <p className="manual-help">发布中心会检查各平台字数，并沿用品牌联系入口。提交前可逐平台核对。</p>
        </section>
      </fieldset>
      <aside className="manual-sidebar">
        <section className="manual-panel">
          <div className="manual-panel-heading"><h2>发布到哪些账号</h2><span className="manual-count">已选 {selected.length}</span></div>
          <fieldset disabled={disabled} className="manual-accounts">
            <legend className="manual-sr-only">选择目标账号</legend>
            {accounts.map(account => <label key={account.id} className={`manual-account ${selected.includes(account.id) ? 'is-selected' : ''}`}>
              <input type="checkbox" disabled={!supportsContentLanguage(platforms[account.spec_id], language, account.language)} checked={selected.includes(account.id)} onChange={e => { setSelected(current => e.target.checked ? [...current, account.id] : current.filter(x => x !== account.id)); setDirty(true) }} />
              <span><strong>{account.name}</strong><small>{platformNames[platforms[account.spec_id]] || platforms[account.spec_id] || '社媒账号'} · {supportsContentLanguage(platforms[account.spec_id], language, account.language) ? languageNames[language] : '不支持本次语言'}</small></span>
            </label>)}
            {!accounts.length && !busy && <p className="manual-help">暂无可发布账号，请联系管理员添加。</p>}
          </fieldset>
          <p className="manual-help">本次为{languageNames[language]}稿。所选账号共用这份文案，不同语言分别保存并建立任务。</p>
        </section>
        <section className="manual-panel manual-submit">
          <h2>准备交付</h2>
          <p className="manual-help">保存后可以继续编辑。建立任务后，前往发布中心审核并选择发布时间。</p>
          <div className="manual-save-status" role="status">{busy || (dirty ? '有未保存的修改' : saved ? '已保存' : '填写内容后保存')}</div>
          <button className="btn btn-primary" disabled={disabled || !ready} onClick={() => void save(true)}>保存并建立发布任务</button>
          <button className="btn" disabled={disabled || !ready} onClick={() => void save(false)}>仅保存内容</button>
          {(!ready && !locked) && <p className="manual-help">请补齐标题、图片、文案和目标账号。</p>}
          {locked && <Link className="btn" href={`/publish?content_id=${id}`}>前往发布中心</Link>}
        </section>
      </aside>
    </div>
  </div>
}
