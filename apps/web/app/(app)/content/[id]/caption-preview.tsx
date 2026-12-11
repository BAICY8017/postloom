'use client'

/** 这里只是后台校对预览，社媒中的链接可点击性仍由平台决定。 */
export default function CaptionPreview({ text }: { text: string }) {
  return <details className="mp-caption-preview"><summary>查看正文排版与联系链接</summary>
    <div>{text.split(/(https:\/\/[^\s]+)/g).map((part, index) => {
      if (!part.startsWith('https://')) return <span key={index}>{part}</span>
      try { const url = new URL(part); if (url.username || url.password) throw new Error() }
      catch { return <span key={index}>{part}</span> }
      return <a key={index} href={part} target="_blank" rel="noreferrer">{part}</a>
    })}</div><small>后台链接可直接打开。发布后是否可点击由平台决定；主页入口未确认时不承诺可点击。</small>
  </details>
}
