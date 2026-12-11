'use client'

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createSupabaseBrowser } from '@/lib/supabase/client'
import { LanguageSwitch } from '../i18n-runtime'

// next 来自地址栏，只允许站内绝对路径，避免登录后被构造参数带去外站。
// 第二个字符不能是 / 或 \：浏览器把「//」和「/\」开头的地址都当成外站。控制字符（换行、制表符）
// 会被浏览器在解析时悄悄删掉，「/<制表符>/外站」删完就成了「//外站」，所以一并拒绝。
const safeNextPath = (v: string | null) =>
  v && /^\/(?![/\\])/.test(v) && ![...v].some((c) => c.charCodeAt(0) < 32) ? v : '/'

function LoginForm() {
  const router = useRouter()
  const params = useSearchParams()
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(null)
    const { error } = await createSupabaseBrowser().auth.signInWithPassword({
      email: account.trim(), password,
    })
    if (error) {
      setErr(error.message.includes('Invalid login') ? '账号或密码不正确' : error.message)
      setBusy(false)
      return
    }
    router.push(safeNextPath(params.get('next')))
    router.refresh()
  }

  return (
    <form onSubmit={submit} style={S.card}>
      {/* 标志与产品名不翻译 */}
      <h1 style={{ ...S.title, display: 'flex', alignItems: 'center', gap: 10 }} data-no-i18n><img src="/icon.svg" alt="" width={32} height={32} style={{ borderRadius: 8 }} />Postloom</h1>
      <p style={S.sub}>请使用管理员分配的账号登录</p>

      {err && <div className="alert alert-danger" style={{ marginBottom: 14 }}>{err}</div>}

      <div style={{ marginBottom: 12 }}>
        <label className="label" htmlFor="login-email">邮箱</label>
        <input
          id="login-email" className="input" type="email" required autoFocus autoComplete="username"
          spellCheck={false} autoCapitalize="none"
          value={account} onChange={(e) => setAccount(e.target.value)}
          placeholder="name@example.com"
        />
      </div>
      <div style={{ marginBottom: 18 }}>
        <label className="label" htmlFor="login-password">密码</label>
        <input
          id="login-password" className="input" type="password" required autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
        />
      </div>

      <button className="btn btn-primary" style={{ width: '100%', padding: 10 }} disabled={busy}>
        {busy ? <><span className="spin" /> 登录中…</> : '登录'}
      </button>
      <LanguageSwitch className="input" style={{ marginTop: 16 }} />
    </form>
  )
}

export default function LoginPage() {
  return (
    <main style={S.page}>
      <Suspense fallback={<div className="mute">载入中…</div>}>
        <LoginForm />
      </Suspense>
    </main>
  )
}

const S: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: 24,
    background: 'linear-gradient(150deg, #0f2540 0%, #123b52 45%, #0b6b6b 100%)',
  },
  card: {
    width: '100%', maxWidth: 380, background: 'var(--panel)',
    border: '1px solid var(--line)', borderRadius: 12, padding: '32px 30px',
    boxShadow: '0 20px 60px rgba(0,0,0,.25)',
  },
  title: { fontSize: 21, fontWeight: 700, marginBottom: 5 },
  sub: { fontSize: 13, color: 'var(--mute)', marginBottom: 22 },
}
