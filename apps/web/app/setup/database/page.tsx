import Link from 'next/link'
import SupabaseConnection from './supabase-connection'
import '../../(app)/settings/setup.css'

export const dynamic = 'force-dynamic'

export default function DatabaseSetupPage() {
  const install = process.env.APP_ENABLE_LOCAL_SETUP === 'true' && process.env.NODE_ENV === 'development' &&
    !process.env.LOCAL_DATABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_URL
  return <main className="database-setup">
    <section className="setup-card">
      <h1>连接 Supabase</h1>
      <SupabaseConnection install={install} />
      <Link href="/login">返回登录</Link>
    </section>
  </main>
}
