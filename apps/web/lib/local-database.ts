import { Pool } from 'pg'

let pool: Pool | undefined
export function localDatabase() {
  const url = process.env.LOCAL_DATABASE_URL
  if (!url) throw new Error('本地数据库尚未配置')
  // 连接失败不回退旧云库，避免切换后的新数据被分写到两处。
  return pool ??= new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000, statement_timeout: 15000 })
}
export function usesLocalDatabase() { return Boolean(process.env.LOCAL_DATABASE_URL) }
