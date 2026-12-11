'use client'

import { browserConfirmed, publicationResult, type PublicationState } from '@/lib/publish-delivery'
import { APP_TIMEZONE } from '@/lib/timezone'

export function PublicationResult({ task, compact = false, actionLink = true, showCheckedAt = true }: { task: PublicationState; compact?: boolean; actionLink?: boolean; showCheckedAt?: boolean }) {
  const result = publicationResult(task)
  let publicUrl: string | null = null
  try {
    const url = new URL((task.postiz_status === 'inbox' && task.manual_confirmed_at) || browserConfirmed(task) ? task.manual_published_url || '' : task.published_url || '')
    if (url.protocol === 'https:' && !url.username && !url.password) publicUrl = url.toString()
  } catch { /* 旧人工记录可能不是有效网址，不生成可点击链接。 */ }
  const color = result.tone === 'ok' ? 'var(--ok)' : result.tone === 'warn' ? 'var(--danger)' : 'var(--mute)'
  return <div style={{ fontSize: compact ? 11 : 12, lineHeight: 1.65, overflowWrap: 'anywhere' }}>
    <strong style={{ color }}>{result.label}</strong>
    {result.detail && <div style={{ color: 'var(--mute)' }}>{result.detail}</div>}
    {task.closed_at && <div className="mute">结案：{task.closed_username || '运营人员'} · {new Date(task.closed_at).toLocaleString('zh-CN', {timeZone:APP_TIMEZONE})}</div>}
    {task.manual_confirmed_at && <div className="mute">人工确认：{task.manual_confirmed_username || '未记录'} · {new Date(task.manual_confirmed_at).toLocaleString('zh-CN', {timeZone:APP_TIMEZONE})}</div>}
    {!task.closed_at && task.postiz_sync_error && <div style={{ color: 'var(--danger)' }}>核对暂未完成：{task.postiz_sync_error}</div>}
    {showCheckedAt && task.postiz_post_id && <div className="mute">{task.postiz_synced_at
      ? `最近核实：${new Date(task.postiz_synced_at).toLocaleString('zh-CN', {timeZone:APP_TIMEZONE})}` : '尚未完成首次核对'}</div>}
    {publicUrl && (!task.postiz_sync_error || result.label === '人工确认已公开') && ['平台已公开', '人工标记已发', '人工确认已公开'].includes(result.label) && <a href={publicUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>查看原帖 ↗</a>}
    {actionLink && task.id && result.tone === 'warn' && <a href={`/publish?task_id=${encodeURIComponent(task.id)}`} onClick={e => e.stopPropagation()}>去处理 →</a>}
    {!task.closed_at && task.id && !task.snapshot_only && task.postiz_status === 'published' && <a style={{ marginLeft: 10 }} href={`/analytics?task_id=${encodeURIComponent(task.id)}`} onClick={e => e.stopPropagation()}>查看数据 →</a>}
  </div>
}
