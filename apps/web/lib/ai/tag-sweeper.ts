// ============================================================
// 打标清扫队列
//
// 上传后的打标原来是「请求里顺手起个后台循环」—— 容器一重启，
// 正在跑的变成永远的 running 孤儿，没跑到的 pending 也没人管。
// 批量灌几百张时这不可接受。
//
// 这里做成进程级的清扫：
//  · 进程启动时把所有 running 重置回 pending —— 打标只在本进程里
//    跑，启动瞬间库里的 running 必然是上个进程留下的孤儿
//  · 之后每 90 秒扫一轮 pending，按租户逐批消化
//  · failed 不自动重试 —— 永久坏图会无限烧钱，留给界面上的
//    「批量打标」按钮手动重试
// ============================================================
import { createSupabaseAdmin } from '../supabase/server'
import { getSettings,getDefaultTenantId } from '../settings'
import { tagPending } from './tag-material'

const g = globalThis as unknown as { __tagSweeper?: boolean }
let sweeping = false

async function sweep() {
  if (sweeping) return
  sweeping = true
  try {
    const admin = createSupabaseAdmin()
    const tenant=await getDefaultTenantId()
    const { data } = await admin.from('asset_material')
      .select('tenant_id').eq('tenant_id',tenant).eq('ai_status', 'pending').limit(400)
    const tenants = [...new Set((data ?? []).map((r) => r.tenant_id as string))]
    for (const t of tenants) {
      // 用户明确关掉自动打标就不碰，等他手动点
      const { auto_tag_on_upload } = await getSettings(t, ['auto_tag_on_upload'])
      if (auto_tag_on_upload === 'false') continue
      const r = await tagPending(t, 8, null, ['pending'])
      if (r.total) {
        console.log(`[tag-sweeper] ${t.slice(0, 8)}: 完成 ${r.done} 失败 ${r.failed}`)
      }
    }
  } catch {
    console.error('[tag-sweeper] 本轮处理未完成，稍后重试')
  } finally {
    sweeping = false
  }
}

export function startTagSweeper() {
  if (g.__tagSweeper) return
  g.__tagSweeper = true

  void (async () => {
    try {
      // 启动即回收孤儿：本进程刚起，库里的 running 都是上个进程的
      const tenant=await getDefaultTenantId()
      const { error } = await createSupabaseAdmin()
        .from('asset_material')
        .update({ ai_status: 'pending', ai_error: null })
        .eq('tenant_id',tenant).eq('ai_status', 'running')
      if (!error) console.log('[tag-sweeper] 已回收上个进程遗留的 running')
    } catch { /* 数据库还没就绪就算了，下一轮扫会补 */ }
  })()

  // 起来 10 秒后先扫一轮，之后每 90 秒一轮
  setTimeout(() => { void sweep() }, 10_000)
  setInterval(() => { void sweep() }, 90_000)
  console.log('[tag-sweeper] 已启动')
}
