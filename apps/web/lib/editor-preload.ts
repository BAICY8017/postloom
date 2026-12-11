/** 只预载代码，不预读内容稿件；鼠标移到编辑入口时即可并行下载对应工作台。 */
export function preloadEditor(mode?: string) {
  if (mode === 'manual') return
  if (mode === 'aigc') void import('@/app/(app)/content/[id]/aigc-wizard').catch(()=>{})
  else if (mode === 'video') void import('@/app/(app)/content/[id]/video-editor').catch(()=>{})
  else void import('@/app/(app)/content/[id]/wizard').catch(()=>{})
}
