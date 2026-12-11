import Link from 'next/link'

interface ContactNoticeProps {
  account_id: string
  platform: string
  platformLabel: string
  contact_url?: string
  contact_profile_url?: string
}

export function ContactNotice({ platformLabel, ...t }: ContactNoticeProps) {
  return (
    <details style={{ marginBottom: 12, padding: 12, borderRadius: 8, background: '#f1f8f7', fontSize: 13, lineHeight: 1.8 }}>
      <summary>咨询入口建议 · 不影响发布</summary>
      <p>这项检查只决定正文如何引导咨询。定时、排队、失败或公开结果请以上方发布状态为准。</p>
      {t.contact_profile_url ? <>
        <strong>主页已确认的入口与本篇咨询网址不同</strong>
        <p>两个入口可能都可用，也可能记录不同的咨询来源。请按本篇推广目的核对，无需为了消除提示反复更换主页链接。</p>
        <div>主页已确认：<a href={t.contact_profile_url} target="_blank" rel="noreferrer">{t.contact_profile_url}</a></div>
      </> : <>
        <strong>App 尚未记录当前账号的主页咨询入口</strong>
        <p>如果 {platformLabel} 主页已经有可点击的咨询链接，打开核对后在账号设置登记实际网址。仅填写 App 不会修改平台主页。</p>
      </>}
      <div>本篇咨询网址：{t.contact_url || '使用品牌联系入口'}</div>
      <p>{t.platform === 'instagram' ? '当前可复制正文使用私信引导。' : '当前可复制正文提示读者复制咨询网址到浏览器。'}已提交的正文以平台任务为准，账号设置的更改不会自动改写已提交内容。</p>
      <Link href={`/accounts?account_id=${encodeURIComponent(t.account_id)}#account-${t.account_id}`}>核对这个账号的主页入口 →</Link>
    </details>
  )
}
