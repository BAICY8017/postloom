'use client'

// ============================================================
// 成员与账号
//
// 管理员可直接设置，也可交给成员本人设置；密码只留在当前表单。
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { useReadFeedback, ReadFeedback } from '../read-feedback'
import { passwordIssues } from '@/lib/password-policy'

interface Member {
  id: string
  role: string
  status: string
  created_at: string
  user: { id: string; email: string; name: string; status: string } | null
}

export default function TeamPage() {
  const {read,failed}=useReadFeedback()
  const [members, setMembers] = useState<Member[]>([])
  const [me, setMe] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)

  const [account, setAccount] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('member')
  const [passwordMode, setPasswordMode] = useState('direct')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [passwordMember, setPasswordMember] = useState<Member | null>(null)
  const [memberPassword, setMemberPassword] = useState('')
  const [memberConfirmation, setMemberConfirmation] = useState('')
  const submitting = useRef(false)
  const canSetPassword = password.length > 0 && password === confirmation && passwordIssues(password).length === 0
  const canSetMemberPassword = memberPassword.length > 0 && memberPassword === memberConfirmation && passwordIssues(memberPassword).length === 0

  const load = useCallback(async () => {
    setLoading(true)
    await read(async()=>{try{
    const r = await fetch('/api/team')
    if (r.status === 403) { setForbidden(true); setLoading(false); return }
    const j = await r.json()
    if(!r.ok)throw new Error('读取失败')
    setMembers(j.members ?? []); setMe(j.me ?? null); setLoading(false)
    }finally{setLoading(false)}})
  }, [read])
  useEffect(() => { void load() }, [load])

  async function add() {
    if (!account.trim() || submitting.current || (passwordMode === 'direct' && !canSetPassword)) return
    submitting.current = true
    setBusy(true); setMsg(null); setLink(null)
    try {
    const r = await fetch('/api/team', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, name, role, ...(passwordMode === 'direct' ? { password } : {}) }),
    })
    const j = await r.json()
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '添加失败' }); return }
    setAccount(''); setName(''); setPassword(''); setConfirmation('')
    if (j.inviteLink) setLink({ email: j.email, url: j.inviteLink })
    setMsg({ ok: Boolean(j.passwordSet || j.inviteLink || j.shared), text: j.passwordSet ? `已添加 ${j.email}，密码已设置，可直接登录，无需再次重设。` : j.inviteLink ? `已添加 ${j.email}` : j.hint ?? '成员已添加，请重新生成设置密码链接' })
    await load()
    } catch {
      setMsg({ ok: false, text: '暂时无法确认添加结果，请重新读取成员列表后再操作。' })
    } finally { setBusy(false); submitting.current = false }
  }

  function closePassword() {
    setPasswordMember(null); setMemberPassword(''); setMemberConfirmation('')
  }

  async function savePassword() {
    if (!passwordMember || !canSetMemberPassword || submitting.current) return
    submitting.current = true
    setBusy(true); setMsg(null); setLink(null)
    try {
      const r = await fetch('/api/team/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: passwordMember.id, password: memberPassword }),
      })
      const j = await r.json()
      if (!r.ok) { setMsg({ ok: false, text: j.error ?? '设置失败，请重试' }); return }
      setMsg({ ok: true, text: `${passwordMember.user?.email} 的密码已设置，可直接登录，无需再次重设。` })
      closePassword()
    } catch {
      setMsg({ ok: false, text: '暂时无法确认设置结果，请稍后重试。' })
    } finally { setBusy(false); submitting.current = false }
  }

  async function patch(id: string, body: Record<string, unknown>) {
    if (submitting.current) return
    submitting.current = true
    setBusy(true); setMsg(null)
    try {
    const r = await fetch('/api/team', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...body }),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '修改失败' }); return }
    await load()
    } catch { setMsg({ ok: false, text: '修改结果未能确认，请重新读取成员列表。' }) }
    finally { setBusy(false); submitting.current = false }
  }

  async function resetLink(email: string) {
    if (submitting.current) return
    submitting.current = true
    setBusy(true); setMsg(null); setLink(null); closePassword()
    try {
    const r = await fetch('/api/team', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    const j = await r.json()
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '生成失败' }); return }
    setLink({ email, url: j.inviteLink })
    } catch { setMsg({ ok: false, text: '生成链接失败，请稍后重试。' }) }
    finally { setBusy(false); submitting.current = false }
  }

  if (forbidden) {
    return (
      <div style={{ padding: 56, textAlign: 'center' }}>
        <div style={{ fontSize: 30, marginBottom: 12 }}>⚇</div>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>只有管理员能管理成员</div>
        <div className="mute" style={{ fontSize: 13 }}>需要访问请联系管理员。</div>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 760 }}>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <h1 style={S.h1}>成员与账号</h1>
      <p className="mute" style={{ fontSize: 13, marginTop: 4, marginBottom: 18, lineHeight: 1.6 }}>
        管理员负责成员、AI 模型、系统密钥和全局平台规格。运营人员可使用日常运营功能。
        可直接为成员设置密码，保存后即可登录；也可选择生成链接，让成员本人设置。
      </p>
      <div style={S.card}>
        <b>两种角色的权限</b>
        <p className="small mute" style={{ lineHeight: 1.8 }}>共同权限：总看板、内容制作、发布与排期、运营数据、素材、账号资料、平台连接、文案资料、版式模板、品牌资料和操作记录。</p>
        <p className="small mute" style={{ lineHeight: 1.8 }}>管理员额外权限：添加或停用成员、调整角色、设置 AI 模型、修改系统密钥及全局平台规格。停用成员后停止其团队访问；不能停用自己或移除最后一位管理员。</p>
      </div>

      {msg && (
        <div role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 12 }}>
          {msg.text}
        </div>
      )}

      {link && (
        <div className="alert alert-info" style={{ marginBottom: 14 }}>
          <b>{link.email} 的设密码链接</b>
          <div className="mute" style={{ fontSize: 11.5, margin: '6px 0', lineHeight: 1.7 }}>
            私下发给本人，无需先登录。本人点击验证后设置密码；链接过期或已使用时，请重新生成。
            <b>这个链接等同于一次登录权限，别发到公开群里。</b>
          </div>
          <div style={S.linkBox}>
            <input className="input" readOnly value={link.url} style={{ flex: 1, fontSize: 11 }}
              onFocus={(e) => e.currentTarget.select()} />
            <button className="btn btn-sm" onClick={() => {
              void navigator.clipboard.writeText(link.url)
              setMsg({ ok: true, text: '链接已复制' })
            }}>复制</button>
            <button className="btn btn-sm" onClick={() => setLink(null)}>收起</button>
          </div>
        </div>
      )}

      <form style={S.card} onSubmit={(e) => { e.preventDefault(); void add() }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>添加成员</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="input" style={{ maxWidth: 180 }} type="email" required placeholder="name@example.com"
            aria-label="新成员账号" autoComplete="off" disabled={busy} value={account} onChange={(e) => setAccount(e.target.value)} />
          <input className="input" style={{ maxWidth: 130 }} placeholder="姓名（选填）"
            aria-label="新成员姓名" disabled={busy} value={name} onChange={(e) => setName(e.target.value)} />
          <select className="input" style={{ maxWidth: 120 }} value={role}
            aria-label="新成员角色" disabled={busy} onChange={(e) => setRole(e.target.value)}>
            <option value="member">运营人员</option>
            <option value="admin">管理员</option>
          </select>
        </div>
        <fieldset disabled={busy} style={{ border: 0, margin: '14px 0', padding: 0 }}>
          <legend className="label">密码设置方式</legend>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <label><input type="radio" name="password-mode" value="direct" checked={passwordMode === 'direct'} onChange={() => setPasswordMode('direct')} /> 管理员直接设置</label>
            <label><input type="radio" name="password-mode" value="invite" checked={passwordMode === 'invite'} onChange={() => { setPasswordMode('invite'); setPassword(''); setConfirmation('') }} /> 本人通过链接设置</label>
          </div>
        </fieldset>
        {passwordMode === 'direct' ? <PasswordFields prefix="new-member" password={password} confirmation={confirmation} setPassword={setPassword} setConfirmation={setConfirmation} disabled={busy} />
          : <p className="small mute">添加后生成一次性链接，由你私下发给本人设置密码。</p>}
        <button type="submit" className="btn btn-primary" disabled={!account.trim() || busy || (passwordMode === 'direct' && !canSetPassword)}>
          {busy ? '处理中…' : passwordMode === 'direct' ? '添加成员并设置密码' : '添加成员并生成链接'}
        </button>
      </form>



      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {members.map((m) => {
            const isMe = m.user?.id === me
            return (
              <div key={m.id} style={{ ...S.card, opacity: m.status === 'active' ? 1 : 0.55 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {m.user?.name || m.user?.email?.split('@')[0]}
                      {isMe && <span style={S.meTag}>我</span>}
                    </div>
                    <div className="mute" style={{ fontSize: 11, marginTop: 2 }}>{m.user?.email}</div>
                  </div>
                  <div style={{ flex: 1 }} />
                  <select className="input" style={S.sel} value={m.role} disabled={busy}
                    onChange={(e) => void patch(m.id, { role: e.target.value })}>
                    <option value="admin">管理员</option>
                    <option value="member">运营人员</option>
                  </select>
                  <select className="input" style={S.sel} value={m.status} disabled={busy}
                    onChange={(e) => void patch(m.id, { status: e.target.value })}>
                    <option value="active">启用</option>
                    <option value="disabled">停用</option>
                  </select>
                  <button className="btn btn-sm" disabled={busy || m.status !== 'active' || !m.user}
                    onClick={() => { closePassword(); setPasswordMember(m); setMsg(null); setLink(null) }}>
                    设置密码
                  </button>
                  <button className="btn btn-sm" disabled={busy || m.status !== 'active' || !m.user}
                    onClick={() => m.user?.email && resetLink(m.user.email)}>
                    生成设密链接
                  </button>
                </div>
                {passwordMember?.id === m.id && <form style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--line)' }} onSubmit={(e) => { e.preventDefault(); void savePassword() }}>
                  <b>为 {passwordMember.user?.name || passwordMember.user?.email} 设置密码</b>
                  <p className="small mute">{passwordMember.user?.email} · 保存后使用新密码登录，无需再次重设。</p>
                  <PasswordFields prefix="existing-member" password={memberPassword} confirmation={memberConfirmation} setPassword={setMemberPassword} setConfirmation={setMemberConfirmation} disabled={busy} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="submit" className="btn btn-primary" disabled={busy || !canSetMemberPassword}>{busy ? '保存中…' : '保存密码'}</button>
                    <button type="button" className="btn" disabled={busy} onClick={closePassword}>取消</button>
                  </div>
                </form>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function PasswordFields({ prefix, password, confirmation, setPassword, setConfirmation, disabled }: {
  prefix: string; password: string; confirmation: string; setPassword: (value: string) => void; setConfirmation: (value: string) => void; disabled: boolean
}) {
  const issues = password ? passwordIssues(password) : []
  return <div style={{ marginBottom: 14 }}>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      <label style={{ flex: '1 1 220px' }}><span className="label">新密码</span>
        <input id={`${prefix}-password`} type="password" className="input" autoComplete="new-password" required minLength={12} maxLength={128} disabled={disabled} autoFocus={prefix === 'existing-member'} value={password} onChange={e => setPassword(e.target.value)} />
      </label>
      <label style={{ flex: '1 1 220px' }}><span className="label">再次输入密码</span>
        <input id={`${prefix}-confirmation`} type="password" className="input" autoComplete="new-password" required minLength={12} maxLength={128} disabled={disabled} value={confirmation} onChange={e => setConfirmation(e.target.value)} />
      </label>
    </div>
    <p className="small mute" style={{ margin: '8px 0' }}>12–128 位，包含大小写字母、数字和符号。设好后私下告知成员，即可直接登录。</p>
    {issues.length > 0 && <div className="small" role="alert">{issues.join('；')}</div>}
    {confirmation && confirmation !== password && <div className="small" role="alert">两次输入的密码不一致</div>}
  </div>
}

const S: Record<string, React.CSSProperties> = {
  h1: { fontSize: 20, fontWeight: 700 },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14, marginBottom: 12 },
  sel: { maxWidth: 110, height: 30, fontSize: 12, padding: '0 8px' },
  meTag: { fontSize: 10, color: '#fff', background: 'var(--accent)', padding: '1px 6px', borderRadius: 3, marginLeft: 6 },
  linkBox: { display: 'flex', gap: 6, alignItems: 'center' },
}
