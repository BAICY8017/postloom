import Link from 'next/link'
import { getCurrentUser } from '@/lib/supabase/server'

export default async function AdminBoundary({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  if (user?.role !== 'admin' || !user.tenantId) return <div role="alert"><h1>仅管理员可管理关键配置</h1><p className="mute">如需调整成员、AI 模型或系统配置，请联系管理员。</p><Link className="btn" href="/dashboard">返回总看板</Link></div>
  return <>{children}</>
}
