'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import './setup.css'
import SupabaseConnection from '../../setup/database/supabase-connection'

interface Setting {
  id: string
  category: string
  key: string
  label: string
  description: string | null
  value_type: 'string' | 'number' | 'boolean' | 'select' | 'textarea'
  options: string[] | null
  value: string | null
  is_secret: boolean
  required: boolean
  needs_restart: boolean
  has_value: boolean
  updated_at: string
}

const CATEGORIES: Record<string, { name: string; hint: string }> = {
  storage:  { name: '素材存储', hint: '素材与渲染成品的存放位置' },
  ai:       { name: 'AI 模型',  hint: '文案生成与图片打标' },
  render:   { name: '渲染',     hint: '版面生成引擎与并发' },
  platform: { name: '发布服务', hint: '各社媒平台的开发者应用' },
  general:  { name: '通用',     hint: '内容配比与复用规则' },
}

const STEPS = [
  { id: 'database', title: '数据库' },
  { id: 'storage', title: '素材存储' },
  { id: 'accounts', title: '社媒账号' },
  { id: 'postiz', title: 'Postiz' },
  { id: 'ai', title: 'AI 接口' },
] as const
const STORAGE_NAMES: Record<string, string> = { local: '本机对象存储', r2: 'Cloudflare R2', s3: 'Amazon S3 / 兼容服务' }
const AI_KEYS = ['ai_base_url', 'ai_api_key', 'model_copy', 'model_vision', 'image_model']
const POSTIZ_KEYS = ['postiz_api_url', 'postiz_api_key']
const DATABASES = { local: '本机 PostgreSQL', supabase: 'Supabase' }
type Database = keyof typeof DATABASES
const OPTIONAL_KEYS = ['r2_bucket_private', 'r2_bucket_public', 'r2_public_base_url', 'model_vision', 'image_model']

export default function SettingsPage() {
  const [items, setItems] = useState<Setting[]>([])
  const [step, setStep] = useState(0)
  const [advanced, setAdvanced] = useState(false)
  const [database, setDatabase] = useState<Database>('supabase')
  const [databaseGuide, setDatabaseGuide] = useState<Database | null>(null)
  const [accountCount, setAccountCount] = useState<number | null>(null)
  const [postizCheck, setPostizCheck] = useState('')
  const [checkingPostiz, setCheckingPostiz] = useState(false)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [forbidden, setForbidden] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null)

  useEffect(() => {
    const initial = STEPS.findIndex(item => `#${item.id}` === window.location.hash)
    if (initial >= 0) setStep(initial)
    void load()
  }, [])

  async function load() {
    setLoading(true)
    try {
      const r = await fetch('/api/settings')
      const j = await r.json()
      if (r.status === 403) { setForbidden(true); return false }
      if (!r.ok) throw new Error(j.error ?? '读取失败')
      setItems(j.settings)
      setDatabase(j.database)
      setAccountCount(j.accountCount)
      setLoaded(true)
      setEdits({})
      return true
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : '读取失败' })
      return false
    } finally {
      setLoading(false)
    }
  }

  async function save(next = false) {
    if (Object.keys(edits).length === 0) {
      if (next) setStep(n => Math.min(n + 1, STEPS.length))
      return
    }
    setSaving(true); setMsg(null)
    try {
      const r = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ updates: edits }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? '保存失败')
      if (!await load()) return
      setPostizCheck('')
      if (next) setStep(n => Math.min(n + 1, STEPS.length))
      setMsg(
        j.needsRestart?.length
          ? { kind: 'warn', text: `已保存 ${j.updated.length} 项。其中 ${j.needsRestart.join('、')} 需要重启容器才生效。` }
          : { kind: 'ok', text: `已保存 ${j.updated.length} 项，立即生效。` },
      )
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : '保存失败' })
    } finally {
      setSaving(false)
    }
  }

  async function checkPostiz() {
    setCheckingPostiz(true)
    setPostizCheck('')
    try {
      const response = await fetch('/api/settings/postiz-test', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '连接失败，请检查地址和密钥。')
      const count = data.enabledCount
      setPostizCheck(count ? `连接成功，发现 ${count} 个启用频道。下一步到平台连接核对账号。` : '连接成功。请在 Postiz 授权至少一个频道。')
    } catch (error) {
      setPostizCheck(error instanceof Error ? error.message : '连接失败，请稍后重试。')
    } finally {
      setCheckingPostiz(false)
    }
  }

  const grouped = items.reduce<Record<string, Setting[]>>((acc, s) => {
    // 旧实例的数据库里可能留有通知类配置定义，通用版没有用到它们的功能，不展示。
    if (s.category !== 'notify') (acc[s.category] ??= []).push(s)
    return acc
  }, {})
  const dirty = Object.keys(edits).length

  const active = STEPS[step]?.id
  const find = (key: string) => items.find(item => item.key === key)
  const present = (key: string) => {
    const item = find(key)
    return Boolean(item?.is_secret ? item.has_value : item?.value?.trim())
  }
  const provider = edits.storage_provider || find('storage_provider')?.value || 'r2'
  const savedProvider = find('storage_provider')?.value || 'r2'
  const storageReady = ['r2_access_key_id', 'r2_secret_access_key',
    ...(savedProvider === 'r2' ? ['r2_account_id'] : ['storage_region']),
    ...(savedProvider === 'local' ? ['storage_endpoint'] : []),
  ].every(present)
  const postizReady = POSTIZ_KEYS.every(present)
  const aiReady = AI_KEYS.slice(0, 3).every(present)
  const status = {
    database: DATABASES[database],
    storage: storageReady ? '已填写' : '未配置',
    accounts: accountCount === null ? '待检查' : accountCount ? `已启用 ${accountCount} 个` : '未配置',
    postiz: postizReady ? '已填写' : '未配置',
    ai: aiReady ? '已填写' : '未配置',
  }
  const storageFields = (grouped.storage ?? []).filter(item =>
    provider === 'r2' ? !['storage_endpoint', 'storage_region'].includes(item.key) : item.key !== 'r2_account_id')
  const visible = advanced ? Object.entries(grouped) : active === 'storage' ? [['storage', storageFields] as const]
    : active === 'postiz' ? [['platform', items.filter(item => POSTIZ_KEYS.includes(item.key))] as const]
    : active === 'ai' ? [['ai', items.filter(item => AI_KEYS.includes(item.key))] as const] : []
  const guide = databaseGuide ?? database

  // 非管理员给明确说明，而不是一片空白或一句「读取失败」
  if (forbidden) {
    return (
      <div style={{ padding: 56, textAlign: 'center' }}>
        <div style={{ fontSize: 30, marginBottom: 12 }}>✦</div>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>只有管理员能打开系统配置</div>
        <div className="mute" style={{ fontSize: 13, lineHeight: 1.8 }}>
          这里存放着 存储、AI 和发布服务的设置。
        </div>
      </div>
    )
  }

  return (
    <div style={S.page} className={advanced ? undefined : "settings-simple"}>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>系统配置</h1>
        </div>
        <div className="setup-actions">
          {!advanced && active && <button className="setup-text-button" disabled={saving || !!dirty} onClick={() => setStep(STEPS.length)}>全部配置</button>}
          <button className="setup-text-button" disabled={saving || !!dirty} onClick={() => setAdvanced(!advanced)}>
            {advanced ? '返回初始化' : '高级设置'}
          </button>
        </div>
      </div>

      {msg && (
        <div style={{ ...S.msg, ...(msg.kind === 'ok' ? S.msgOk : msg.kind === 'warn' ? S.msgWarn : S.msgErr) }}>
          {msg.text}
        </div>
      )}

      {!loading && loaded && !advanced && <>
        {active && <header className="setup-step-heading">
          <h2>{STEPS[step].title}</h2>
          <progress aria-label="初始化进度" value={step + 1} max={STEPS.length} />
        </header>}
        {active === 'database' && <section className="setup-card">
          <div className="setup-actions">
            {(Object.keys(DATABASES) as Database[]).map(key => <button key={key} type="button" className="btn"
              aria-pressed={key === guide} onClick={() => setDatabaseGuide(key)}>{DATABASES[key]}</button>)}
          </div>
          {guide === 'supabase' ? <SupabaseConnection /> : <p>当前连接：{DATABASES[database]}。本机数据库由部署环境启动和连接。</p>}
        </section>}
        {active === 'accounts' && <section className="setup-card">
          <h2>添加社媒账号</h2>
          <p>为要发布的平台添加账号，填写平台用户名、成品规格和默认语言。</p>
          <Link className="btn" href="/accounts">管理社媒账号</Link>
        </section>}
        {!active && <section className="setup-card">
          <h2>全部配置</h2>
          <ul className="setup-checklist">
            {STEPS.map((item, index) => <li key={item.id}>
              <button type="button" className="setup-text-button" onClick={() => setStep(index)}>{item.title}</button>
              <span>{status[item.id]}</span>
            </li>)}
          </ul>
        </section>}
      </>}

      {!loading && !loaded && <button className="btn" onClick={() => void load()}>重新读取</button>}
      {loading ? <div style={S.loading}>载入中…</div> : loaded && visible.map(([cat, list]) => (
          <section key={cat} style={S.card}>
            <details className={advanced ? 'setup-section' : 'setup-section setup-section-basic'} open={advanced ? undefined : true}>
            <summary>{CATEGORIES[cat]?.name ?? cat}</summary>
            {!advanced && cat === 'platform' && <p className="setup-section-note">连接 Postiz 后可自动发布并查看运营数据。</p>}
            {(() => {
              function renderField(s: Setting) {
              const edited = s.key in edits
              return (
                <div key={s.id} className="setup-field">
                  <div style={S.labelCol}>
                    <label htmlFor={s.key} style={S.label}>
                      {s.key === 'r2_access_key_id' ? '访问密钥 ID' : s.key === 'r2_secret_access_key' ? '访问密钥' : s.label}
                      {advanced && s.required && <span style={S.req}>必填</span>}
                      {advanced && s.is_secret && <span style={S.tagSecret}>密钥</span>}
                      {s.needs_restart && <span style={S.tagRestart}>需重启</span>}
                    </label>
                    {s.description && advanced && <div style={S.desc}>{s.description}</div>}
                    {advanced && <code style={S.key}>{s.key}</code>}
                  </div>

                  <div style={S.inputCol}>
                    {s.value_type === 'select' ? (
                      <select id={s.key}
                        style={{ ...S.input, ...(edited ? S.inputEdited : {}) }}
                        value={edits[s.key] ?? s.value ?? (s.key === 'storage_provider' ? 'r2' : '')}
                        onChange={(e) => setEdits({ ...edits, [s.key]: e.target.value })}
                      >
                        {(s.options ?? []).map((o) => <option key={o} value={o}>{s.key === 'storage_provider' ? STORAGE_NAMES[o] ?? o : o}</option>)}
                      </select>
                    ) : s.value_type === 'boolean' ? (
                      <label style={S.check}>
                        <input
                          id={s.key} type="checkbox"
                          checked={(edits[s.key] ?? s.value ?? 'false') === 'true'}
                          onChange={(e) =>
                            setEdits({ ...edits, [s.key]: String(e.target.checked) })
                          }
                        />
                        <span>{(edits[s.key] ?? s.value ?? 'false') === 'true' ? '开启' : '关闭'}</span>
                      </label>
                    ) : s.value_type === 'textarea' ? (
                      <textarea id={s.key}
                        style={{ ...S.input, ...S.textarea, ...(edited ? S.inputEdited : {}) }}
                        rows={4}
                        spellCheck={false}
                        value={edits[s.key] ?? s.value ?? ''}
                        placeholder="未设置"
                        onChange={(e) => setEdits({ ...edits, [s.key]: e.target.value })}
                      />
                    ) : (
                      <input id={s.key}
                        style={{ ...S.input, ...(edited ? S.inputEdited : {}) }}
                        type={s.is_secret ? 'password' : s.value_type === 'number' ? 'number' : 'text'}
                        value={edits[s.key] ?? (s.is_secret ? '' : s.value ?? '')}
                        placeholder={s.is_secret ? (s.has_value ? '已配置 · 留空则不修改' : '未配置') : '未设置'}
                        onChange={(e) => setEdits({ ...edits, [s.key]: e.target.value })}
                      />
                    )}
                    <div style={S.status}>
                      {s.is_secret && s.has_value && <span style={S.ok}>✓ 已配置</span>}
                      {s.is_secret && !s.has_value && s.required && <span style={S.miss}>尚未配置</span>}
                      {edited && <span style={S.changed}>已修改</span>}
                    </div>
                  </div>
                </div>
              )
              }
              const optional = advanced ? [] : list.filter(item => OPTIONAL_KEYS.includes(item.key) || provider === 's3' && item.key === 'storage_endpoint')
              const optionalIds = new Set(optional.map(item => item.id))
              return <>
                {list.filter(item => !optionalIds.has(item.id)).map(renderField)}
                {optional.length > 0 && <details className="setup-more">
                  <summary>{cat === 'ai' ? '视觉与生图模型' : '桶名和其他选项'}</summary>
                  {optional.map(renderField)}
                </details>}
              </>
            })()}
            {!advanced && cat === 'platform' && <div className="setup-more">
              <div className="setup-actions">
                <button className="btn" disabled={!postizReady || !!dirty || checkingPostiz} onClick={() => void checkPostiz()}>
                  {checkingPostiz ? '测试中…' : '测试连接'}
                </button>
                <Link href="/connections">核对频道</Link>
                <a href="https://docs.postiz.com/public-api/introduction" target="_blank" rel="noreferrer">接入说明</a>
              </div>
              {postizCheck && <p role="status">{postizCheck}</p>}
            </div>}
            </details>
          </section>
        ))}
      {!loading && loaded && (active || advanced) && <div className="setup-actions setup-footer">
        {advanced ? <>
          {!!dirty && <button className="btn" disabled={saving} onClick={() => setEdits({})}>放弃改动</button>}
          <button className="btn btn-primary" disabled={saving || !dirty} onClick={() => void save()}>保存改动</button>
        </>
          : <>
            {step > 0 && <button className="setup-text-button" disabled={saving || !!dirty} onClick={() => setStep(step - 1)}>上一步</button>}
            {active === 'postiz' && dirty > 0 && <button className="setup-text-button" disabled={saving} onClick={() => void save()}>保存后测试</button>}
            {active !== 'database' && <button className="setup-text-button" disabled={saving} onClick={() => { setEdits({}); setMsg(null); setStep(step + 1) }}>稍后配置</button>}
            <button className="btn btn-primary" disabled={saving} onClick={() => void save(true)}>
              {saving ? '保存中…' : dirty ? '保存并继续' : active === 'ai' ? '查看配置概览' : '下一步'}
            </button>
          </>}
      </div>}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  page: { maxWidth: 940 },
  head: { display: 'flex', alignItems: 'flex-start', gap: 20, marginBottom: 20, flexWrap: 'wrap' },
  h1: { fontSize: 26, marginBottom: 8 },
  msg: { padding: '11px 16px', borderRadius: 7, fontSize: 14, marginBottom: 18, border: '1px solid' },
  msgOk: { background: '#dcf5e8', color: '#136c43', borderColor: '#a9e5c8' },
  msgWarn: { background: '#fdf1d8', color: '#8a5a00', borderColor: '#f0d59a' },
  msgErr: { background: '#fbe4e4', color: '#a11d1d', borderColor: '#f0b4b4' },
  loading: { color: 'var(--mute)', padding: 40, textAlign: 'center' },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 9, marginBottom: 16, overflow: 'hidden' },
  labelCol: {},
  label: { fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  desc: { fontSize: 12.5, color: 'var(--mute)', marginTop: 3, lineHeight: 1.6 },
  key: { fontSize: 11.5, color: 'var(--mute)', opacity: 0.7, marginTop: 4, display: 'inline-block' },
  req: { fontSize: 10.5, background: '#fbe4e4', color: '#a11d1d', padding: '1px 6px', borderRadius: 3, fontWeight: 600 },
  tagSecret: { fontSize: 10.5, background: '#efe6fc', color: '#5b21b6', padding: '1px 6px', borderRadius: 3, fontWeight: 600 },
  tagRestart: { fontSize: 10.5, background: '#fdf1d8', color: '#8a5a00', padding: '1px 6px', borderRadius: 3, fontWeight: 600 },
  inputCol: {},
  input: { width: '100%', border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--ink)', borderRadius: 6, padding: '8px 11px', fontSize: 13.5, fontFamily: 'inherit' },
  inputEdited: { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px rgba(11,107,107,.12)' },
  textarea: {
    minHeight: 88, resize: 'vertical' as const, lineHeight: 1.5,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12,
  },
  check: { display: 'flex', alignItems: 'center', gap: 8, height: 36, fontSize: 13 },
  status: { display: 'flex', gap: 10, marginTop: 5, fontSize: 12 },
  ok: { color: '#136c43' },
  miss: { color: '#a11d1d' },
  changed: { color: 'var(--accent)', fontWeight: 600 },
}
