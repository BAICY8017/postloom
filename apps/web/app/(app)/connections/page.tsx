'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

interface Spec { id: string; platform: string; platform_label: string | null }
interface Account { id: string; spec_id: string; name: string; handle: string | null; enabled: boolean }
interface PostizChannel { id: string; name: string; identifier: string; profile: string | null; disabled: boolean; last_result: { state: string; date: string; message?: string | null } | null }

export default function ConnectionsPage() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [specs, setSpecs] = useState<Spec[]>([])
  const [loading, setLoading] = useState(true)
  const [postizChannels, setPostizChannels] = useState<PostizChannel[]>([])
  const [postizError, setPostizError] = useState<string | null>(null)
  const [historyWarning, setHistoryWarning] = useState<string | null>(null)
  const [checkedAt, setCheckedAt] = useState<string | null>(null)

  async function load() {
      setLoading(true); setPostizError(null); setHistoryWarning(null)
      try {
        const [response, postizResponse] = await Promise.all([
          fetch('/api/accounts'),
          fetch('/api/publish/postiz/channels', { cache: 'no-store' }),
        ])
        const [body, postizBody] = await Promise.all([
          response.json().catch(() => ({})),
          postizResponse.json().catch(() => ({})),
        ])
        if (!response.ok) throw new Error(body.error || '读取账号失败')
        setAccounts((body.accounts ?? []) as Account[])
        setSpecs((body.specs ?? []) as Spec[])
        if (postizResponse.ok) {
          setPostizChannels((postizBody.channels ?? []) as PostizChannel[])
          setHistoryWarning(postizBody.history_warning ?? null); setCheckedAt(postizBody.checked_at ?? null)
        } else { setPostizChannels([]); setPostizError(postizBody.error || '读取 Postiz 连接失败') }
      } catch {
        setPostizChannels([]); setPostizError('读取连接失败，请重试')
      } finally {
        setLoading(false)
      }
  }
  useEffect(() => { void load() }, [])

  const specById = new Map(specs.map((spec) => [spec.id, spec]))
  const enabled = accounts.filter((account) => account.enabled)
  const platforms = [...new Set(enabled.map((account) => specById.get(account.spec_id)?.platform).filter(Boolean))] as string[]

  return <div style={{ maxWidth: 900 }}>
    <div style={S.head}>
      <div>
        <h1 style={S.h1}>平台连接</h1>
        <p className="mute" style={S.sub}>通过 Postiz 连接账号、自动发布并读取运营数据。小红书可导出素材和文案，手动发布。</p>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-sm" disabled={loading} onClick={() => void load()}>重新检查</button>
        <Link href="/settings#postiz" className="btn btn-sm">配置 Postiz</Link>
        <Link href="/accounts" className="btn btn-sm">管理账号资料</Link>
      </div>
    </div>
    <p className="mute" style={S.sub}>频道已匹配 ≠ 平台允许发布。以下同时显示最近 30 天的发布结果；重新授权后仍需用一次实际发布确认。</p>
    <details style={{ marginBottom: 16 }}><summary>授权与引流入口怎么处理？</summary>
      <p>Google 应用若仍在测试状态，YouTube 刷新令牌可能在 7 天后失效；重新授权只恢复当前连接，长期使用还需核对 Google 应用发布及验证状态。</p>
      <p>TikTok Sandbox / 未审核应用不能公开直发。完成官方应用审核前，请下载成片包、复制 TikTok 正文，在 TikTok 手动发布；不会偷偷改为私密发布。</p>
      <p>Instagram / TikTok / YouTube Shorts 的正文网址不能当成可靠的可点击入口。先在平台主页面设置公司联系链接，再到本站「账号」展开对应账号、填写已核对的主页面联系网址。</p>
    </details>
    {checkedAt && <p className="mute" style={S.note}>检查时间：{new Date(checkedAt).toLocaleString()}</p>}
    {(postizError || historyWarning) && <p className="alert alert-warn">{postizError || historyWarning}</p>}

    {loading ? <div className="mute" style={S.empty}>载入中…</div> : !enabled.length ?
      <div style={S.empty}>还没有启用的社媒账号，请先去 <Link href="/accounts" style={{ color: 'var(--accent)' }}>账号</Link> 添加。</div>
      : platforms.map((platform) => {
        const group = enabled.filter((account) => specById.get(account.spec_id)?.platform === platform)
        const label = specs.find((spec) => spec.platform === platform)?.platform_label || platform
        return <section key={platform} style={S.card}>
          <div style={S.cardHead}><b>{label}</b><span className="mute">{group.length} 个账号</span></div>
          {group.map((account) => {
            if (platform === 'xiaohongshu') return <div key={account.id} style={S.row}>
              <AccountInfo account={account} />
              <span style={S.manual}>手动发布</span>
              <span className="mute" style={S.detail}>系统生成图片和正文，你在小红书 App 上传</span>
            </div>
            if (!['facebook', 'instagram', 'threads', 'x', 'tiktok', 'youtube'].includes(platform)) return <div key={account.id} style={S.row}>
              <AccountInfo account={account} /><span style={S.manual}>仅导出</span><span className="mute" style={S.detail}>通用规格不是社交频道，无需连接 Postiz</span>
            </div>
            const candidates = postizChannels.filter((channel) => channel.identifier === platform)
            const wanted = (account.handle ?? '').trim().replace(/^@/, '').toLocaleLowerCase()
            const exact = wanted ? candidates.find((channel) =>
              (channel.profile ?? '').trim().replace(/^@/, '').toLocaleLowerCase() === wanted) : undefined
            const channel = exact ?? (candidates.length === 1 ? candidates[0] : undefined)
            const failed = channel?.last_result?.state === 'ERROR'
            const passed = channel?.last_result?.state === 'PUBLISHED'
            return <div key={account.id} style={S.row}>
              <AccountInfo account={account} />
              {channel ? <>
                <span style={channel.disabled || failed ? S.disconnected : passed ? S.connected : S.manual}>{channel.disabled ? '频道已停用' : failed ? '最近发布失败' : passed ? '有成功发布记录' : '已匹配 · 待验证'}</span>
                <span className="mute" style={S.detail}>Postiz：{channel.name}{channel.last_result ? ` · ${new Date(channel.last_result.date).toLocaleDateString()}` : ''}<br />
                  {channel.disabled ? '请先在 Postiz 恢复连接' : failed ? (channel.last_result?.message || '请在 Postiz 查看失败详情，核对平台权限并按需重新授权。') : passed ? '历史成功不代表当前授权永远有效。' : '尚无近期发布结果，未验证平台权限。'}
                </span>
              </> : <>
                <span style={S.disconnected}>未匹配</span>
                <span className="mute" style={S.detail}>{postizError || (candidates.length > 1 ? '请填写准确的平台用户名' : '请先在 Postiz 连接这个频道')}</span>
              </>}
            </div>
          })}
        </section>
      })}
    <div style={S.note}>海报视频直接使用已生成的 MP4，不会再次把它当图片转码。图文投向 TikTok／YouTube 时才合成视频。连接或重新授权请在 Postiz 完成；小红书仍为手动发布。</div>
  </div>
}

function AccountInfo({ account }: { account: Account }) {
  return <div style={{ flex: 1, minWidth: 0 }}>
    <div style={{ fontWeight: 600 }}>{account.name}</div>
    <div className="mute" style={{ fontSize: 12, marginTop: 4 }}>{account.handle || '未填平台账号名'}</div>
  </div>
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', justifyContent: 'space-between', gap: 20, alignItems: 'flex-start', marginBottom: 18 },
  h1: { fontSize: 22, fontWeight: 700 },
  sub: { fontSize: 13, lineHeight: 1.7, marginTop: 5 },
  card: { border: '1px solid var(--line)', background: 'var(--panel)', borderRadius: 10, overflow: 'hidden', marginBottom: 14 },
  cardHead: { display: 'flex', alignItems: 'baseline', gap: 9, padding: '12px 16px', borderBottom: '1px solid var(--line)' },
  row: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' },
  connected: { fontSize: 12, color: '#136c43', background: '#dcf5e8', padding: '3px 8px', borderRadius: 5 },
  disconnected: { fontSize: 12, color: '#a11d1d', background: '#fbe4e4', padding: '3px 8px', borderRadius: 5 },
  manual: { fontSize: 12, color: '#735c16', background: '#fbf3dc', padding: '3px 8px', borderRadius: 5 },
  detail: { fontSize: 12 },
  empty: { padding: 44, textAlign: 'center', border: '1px dashed var(--line)', borderRadius: 10 },
  note: { color: 'var(--mute)', fontSize: 12, lineHeight: 1.7, padding: '10px 2px' },
}
