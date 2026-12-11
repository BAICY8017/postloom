'use client'

import { useEffect, useRef, useState } from 'react'
import { type SupabaseClient } from '@supabase/supabase-js'
import { createPasswordInviteClient } from '@/lib/supabase/client'
import { passwordIssues } from '@/lib/password-policy'

export default function SetPasswordPage() {
  const client = useRef<SupabaseClient | null>(null)
  const token = useRef('')
  const locked = useRef(false)
  const [stage, setStage] = useState<'loading' | 'invite' | 'password' | 'invalid' | 'done'>('loading')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (client.current) return
    // 独立内存会话：不读写管理员 Cookie，不把恢复链接换成管理员的改密操作。
    client.current = createPasswordInviteClient()
    token.current = new URLSearchParams(window.location.hash.slice(1)).get('token_hash') ?? ''
    window.history.replaceState(null, '', '/set-password')
    setStage(token.current ? 'invite' : 'invalid')
  }, [])

  async function verify() {
    if (locked.current || !token.current || !client.current) return
    locked.current = true; setBusy(true); setError('')
    try {
      // 不在挂载时自动兑换，避免邮件预览或重复渲染消耗一次性凭据。
      const { data, error: failure } = await client.current.auth.verifyOtp({ token_hash: token.current, type: 'recovery' })
      if (failure && (!failure.status || failure.status >= 500 || failure.status === 429)) {
        setError('认证服务暂时不可用或请求过于频繁，请稍后重试。'); return
      }
      if (failure || !data.session || !data.user) { setStage('invalid'); return }
      token.current = ''
      setEmail(data.user.email ?? '')
      setStage('password')
    } catch {
      setError('暂时无法验证，请检查网络后重试。')
    } finally { locked.current = false; setBusy(false) }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (locked.current || stage !== 'password' || !client.current || passwordIssues(pw).length || pw !== confirm) return
    locked.current = true; setBusy(true); setError('')
    try {
      const { error: failure } = await client.current.auth.updateUser({ password: pw })
      if (failure) {
        setError(failure.code === 'same_password' ? '新密码不能与原密码相同。' : '设置未成功，请检查密码要求后重试；若链接已失效，请管理员重新生成。')
        return
      }
      setPw(''); setConfirm(''); setStage('done')
      await client.current.auth.signOut({ scope: 'local' }).catch(() => {})
      client.current = null
    } catch { setError('网络连接异常，请稍后重试。') }
    finally { locked.current = false; setBusy(false) }
  }

  const issues = pw ? passwordIssues(pw) : []
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: 'linear-gradient(150deg, #0f2540, #0b6b6b)' }}>
      <section style={{ width: '100%', maxWidth: 440, padding: 28, background: 'var(--panel)', borderRadius: 16 }}>
        <h1 style={{ fontSize: 24, marginBottom: 12 }}>设置密码</h1>
        {stage === 'loading' && <p>正在准备…</p>}
        {stage === 'invite' && <>
          <p style={{ lineHeight: 1.8 }}>无需先登录，也不需要旧密码。请点击下方按钮验证邀请，再为自己的账号设置密码。</p>
          <button className="btn btn-primary" disabled={busy} onClick={() => void verify()}>{busy ? '验证中…' : '验证邀请并继续'}</button>
        </>}
        {stage === 'invalid' && <div role="alert">
          <p>链接无效、已使用或已过期。</p>
          <p style={{ lineHeight: 1.8 }}>请管理员在「成员与账号」中点击你的「重设密码链接」，把新链接私下发给你。无需先登录。</p>
        </div>}
        {stage === 'password' && <form onSubmit={submit}>
          <p style={{ overflowWrap: 'anywhere' }}>设置账号：<b>{email}</b></p>
          <p className="mute">至少 12 位，包含大小写字母、数字和符号。</p>
          <label className="label" htmlFor="new-password">新密码</label>
          <input id="new-password" className="input" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
          {issues.length > 0 && <p className="mute">还差：{issues.join('、')}</p>}
          <label className="label" htmlFor="confirm-password" style={{ marginTop: 12 }}>再次输入密码</label>
          <input id="confirm-password" className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          {confirm && pw !== confirm && <p role="alert">两次输入不一致</p>}
          <button className="btn btn-primary" style={{ marginTop: 18, width: '100%' }} disabled={busy || !pw || issues.length > 0 || pw !== confirm}>{busy ? '保存中…' : '保存密码'}</button>
          <p className="mute" style={{ fontSize: 12, marginTop: 12 }}>密码由浏览器直接提交给认证服务，管理员不会看到你的密码。</p>
        </form>}
        {stage === 'done' && <>
          <p role="status">密码已设置成功，请使用账号 {email} 和刚设置的密码登录。</p>
          <a className="btn btn-primary" href="/login">前往登录</a>
        </>}
        {error && <p className="alert alert-danger" role="alert">{error}</p>}
      </section>
    </main>
  )
}
