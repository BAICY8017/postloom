'use client'

import { MANAGEMENT_FIELDS, type ManagementInfo } from '@/lib/account-management'

export function ManagementInfoEditor({ value, onChange }: { value: ManagementInfo; onChange: (value: ManagementInfo) => void }) {
  return <section aria-label="登录与管理方式" style={{ margin: '14px 0', padding: 16, background: '#f1f8f7', borderRadius: 10 }}>
    <h2 style={{ fontSize: 15, margin: '0 0 6px' }}>登录与管理方式</h2>
    <p className="mute" style={{ fontSize: 12, lineHeight: 1.7, margin: '0 0 12px' }}>供工作台内运营人员交接查阅。上方是对外品牌账号，这里是用于登录的运营身份。只记录账号与说明，请勿填写密码、验证码或邀请链接；登记不会自动登录、授权或改变平台权限。</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 }}>
      {MANAGEMENT_FIELDS.map(field => <label key={field.key} style={{ display: 'grid', gap: 5, fontSize: 12 }}>
        {field.label}
        {field.key === 'login_account' || field.key === 'management_url'
          ? <input className="input" type={field.key === 'management_url' ? 'url' : 'text'} autoComplete="off"
              value={value[field.key] || ''} maxLength={field.limit} placeholder={field.placeholder}
              onChange={e => onChange({ ...value, [field.key]: e.target.value })} />
          : <textarea className="input" rows={3} style={{ resize: 'vertical', lineHeight: 1.6 }}
              value={value[field.key] || ''} maxLength={field.limit} placeholder={field.placeholder}
              onChange={e => onChange({ ...value, [field.key]: e.target.value })} />}
      </label>)}
    </div>
    {value.management_url?.startsWith('https://') && <a href={value.management_url} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 10, fontSize: 13 }}>打开管理入口 ↗</a>}
    <p className="mute" style={{ fontSize: 12, marginBottom: 0 }}>修改后点击页面顶部“保存”。本区资料不会用于生成公开文案。</p>
  </section>
}
