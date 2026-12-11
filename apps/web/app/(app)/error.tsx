'use client'

import { useRouter } from 'next/navigation'

export default function AppError({reset}:{reset:()=>void}) {
  const router=useRouter()
  return <section className="card" style={{padding:28,maxWidth:640}} role="alert">
    <h1>这个页面暂时没能打开</h1>
    <p className="mute" style={{margin:'12px 0'}}>请重新读取。若刚刚提交过保存、生成或发布，请先核对原任务的状态，避免重复提交。</p>
    <button className="btn btn-primary" onClick={()=>{router.refresh();reset()}}>重新读取页面</button>
  </section>
}
