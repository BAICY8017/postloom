import { getDefaultTenantId } from './settings'
import { syncDuePostizTasks } from './postiz-sync'
import { syncPublicationSnapshotIfDue } from './publication-snapshot'

const g = globalThis as unknown as { __postizSyncWorker?: boolean }
let running = false
export async function sweepPostizResults() {
  if (running) return
  running = true
  try {
    // 当前部署为单租户；先解析租户编号，所有业务查询仍显式限制 tenant_id。
    const tenantId = await getDefaultTenantId()
    const results = await Promise.allSettled([syncDuePostizTasks(tenantId), syncPublicationSnapshotIfDue(tenantId)])
    if (results.some(r => r.status === 'rejected')) throw new Error('同步未完成')
  } catch {
    // 远端错误可能带凭据，只记录固定分类；具体安全提示留在任务的核对结果里。
    console.warn('[postiz-sync] 本轮核对未完成，稍后重试')
  } finally { running = false }
}
export function startPostizSyncWorker() {
  if (g.__postizSyncWorker) return
  g.__postizSyncWorker = true
  setTimeout(() => { void sweepPostizResults() }, 20_000).unref()
  setInterval(() => { void sweepPostizResults() }, 60_000).unref()
  console.log('[postiz-sync] 后台发布结果同步已启动')
}
