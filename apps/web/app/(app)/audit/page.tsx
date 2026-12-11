'use client'

// ============================================================
// 操作记录
// 谁在什么时候改了什么。密钥类改动只记「改了哪个字段」，
// 从不记值 —— 这页本身不能成为泄密渠道。
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback } from '../read-feedback'

interface Log {
  id: number
  action: string
  entity_type: string
  entity_id: string | null
  after: Record<string, unknown> | null
  occurred_at: string
  actor: { name: string | null; email: string | null } | null
}

const ENTITY: Record<string, string> = {
  app_setting: '系统配置', membership: '成员', ai_profile: 'AI 模型分工',
  publish_task: '发布任务',
}
const ACTION: Record<string, string> = {
  create: '新增', update: '修改', delete: '删除',
  set_member_password: '设置成员密码',
  confirm_mobile_publish: '确认手机发布', revoke_mobile_confirmation: '撤销手机发布登记',
}

export default function AuditPage() {
  const {read,failed}=useReadFeedback()
  const [logs, setLogs] = useState<Log[]>([])
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)

  const load=useCallback(async()=>{
    setLoading(true)
    await read(async()=>{try{
      const r = await fetch('/api/audit?limit=200')
      if (r.status === 403) { setForbidden(true); setLoading(false); return }
      const j = await r.json()
      if(!r.ok)throw new Error('读取失败')
      setLogs(j.logs ?? []); setLoading(false)
    }finally{setLoading(false)}})
  },[read])
  useEffect(()=>{void load()},[load])

  if (forbidden) {
    return (
      <div style={{ padding: 56, textAlign: 'center' }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>当前身份无法读取操作记录，请联系管理员检查团队权限</div>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 820 }}>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <h1 style={{ fontSize: 20, fontWeight: 700 }}>操作记录</h1>
      <p className="mute" style={{ fontSize: 13, marginTop: 4, marginBottom: 18 }}>
        谁在什么时候改了什么。密钥类改动只记字段名，从不记值。
      </p>
      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : !logs.length ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>还没有记录</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {logs.map((l) => (
            <div key={l.id} style={S.row}>
              <span className="mute" style={{ fontSize: 11, width: 118, flexShrink: 0 }}>
                {new Date(l.occurred_at).toLocaleString('zh-CN', {
                  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
                })}
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 600, width: 70, flexShrink: 0 }}>
                {l.actor?.name || l.actor?.email?.split('@')[0] || '系统'}
              </span>
              <span style={S.badge}>{ACTION[l.action] ?? l.action}</span>
              <span style={{ fontSize: 12.5 }}>{ENTITY[l.entity_type] ?? l.entity_type}</span>
              {l.after && (
                <span className="mute" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {Array.isArray((l.after as { keys?: string[] }).keys)
                    ? `字段：${((l.after as { keys: string[] }).keys).join('、')}`
                    : JSON.stringify(l.after).slice(0, 80)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  row: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '8px 12px', borderRadius: 7,
    background: 'var(--panel)', border: '1px solid var(--line)',
  },
  badge: {
    fontSize: 11, padding: '1px 7px', borderRadius: 4, flexShrink: 0,
    background: 'var(--bg)', color: 'var(--accent)', fontWeight: 600,
  },
}
