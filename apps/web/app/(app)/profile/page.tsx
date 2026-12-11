'use client'

// ============================================================
// 我的账号
//
// 认证服务负责哈希和撤销旧会话，界面不保存提交后的密码。
// ============================================================
import { useEffect, useState } from 'react'
import { createSupabaseBrowser } from '@/lib/supabase/client'
import { passwordIssues as strength } from '@/lib/password-policy'

export default function ProfilePage() {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    void (async () => {
      const { data } = await createSupabaseBrowser().auth.getUser()
      setEmail(data.user?.email ?? '')
    })()
  }, [])

  const issues = pw ? strength(pw) : []
  const mismatch = Boolean(pw2) && pw !== pw2
  const canSubmit = pw.length > 0 && !issues.length && !mismatch && pw === pw2

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    const { error } = await createSupabaseBrowser().auth.updateUser({ password: pw })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setPw(''); setPw2('')
    setMsg({ ok: true, text: '密码已修改，下次登录用新密码' })
  }

  return (
    <div style={{ maxWidth: 480 }}>
      <h1 style={S.h1}>我的账号</h1>
      <p className="mute" style={{ fontSize: 13, marginTop: 4, marginBottom: 20 }}>
        登录账号：<b>{email.split('@')[0]}</b>（完整地址 {email}）
      </p>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      <form onSubmit={submit} style={S.card}>
        <div style={S.title}>修改密码</div>
        <div className="mute" style={S.note}>
          系统配置里存着 R2、AI 以及后续各平台发布用的密钥，拿到就等于拿到全部对外身份。
          正式发布前请务必换掉初始密码。
        </div>

        <label className="label">新密码</label>
        <input className="input" type="password" autoComplete="new-password"
          value={pw} onChange={(e) => setPw(e.target.value)} placeholder="至少 12 位，含大小写、数字和符号" />
        {issues.length > 0 && (
          <div style={S.warn}>还差：{issues.join('、')}</div>
        )}

        <label className="label" style={{ marginTop: 12 }}>再输一次</label>
        <input className="input" type="password" autoComplete="new-password"
          value={pw2} onChange={(e) => setPw2(e.target.value)} />
        {mismatch && <div style={S.warn}>两次输入不一致</div>}

        <button className="btn btn-primary" style={{ width: '100%', marginTop: 16, padding: 10 }}
          disabled={!canSubmit || busy}>
          {busy ? '提交中…' : '修改密码'}
        </button>

        <div className="mute" style={{ ...S.note, marginTop: 12, marginBottom: 0 }}>
          密码由认证服务处理，页面和操作记录不保存明文；修改后请使用新密码重新登录。
        </div>
      </form>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  h1: { fontSize: 20, fontWeight: 700 },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 20 },
  title: { fontSize: 14, fontWeight: 700, marginBottom: 6 },
  note: { fontSize: 11.5, lineHeight: 1.7, marginBottom: 16 },
  warn: { fontSize: 11.5, color: '#b4442e', marginTop: 5 },
}
