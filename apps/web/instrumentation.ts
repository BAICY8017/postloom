/**
 * Next.js 进程启动钩子。
 * 打标清扫队列在这里起 —— 它必须跟进程同生命周期，
 * 不能挂在某个请求上。
 */
export async function register() {
  // 只读验收或演示用的副本只看页面，不能领取或向外提交真实任务，所以留一个总开关。
  if(process.env.APP_DISABLE_BACKGROUND_WORKERS==='true')return
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const {startLocalAuthMaintenance}=await import('./lib/local-auth-worker')
    startLocalAuthMaintenance()
    const { startTagSweeper } = await import('./lib/ai/tag-sweeper')
    startTagSweeper()
    const { startStorySweeper } = await import('./lib/ai/story-sweeper')
    startStorySweeper()
    const { startPosterWorker } = await import('./lib/video/worker')
    startPosterWorker()
    const { startPostizSyncWorker } = await import('./lib/postiz-sync-worker')
    startPostizSyncWorker()
  }
}
