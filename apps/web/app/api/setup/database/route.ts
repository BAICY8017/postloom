import { randomBytes } from 'node:crypto'
import { open, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { validHostedProject, validPublicKey, validServerKey } from '@/lib/supabase/connection-input'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const origin = req.headers.get('origin')
  const host = req.headers.get('host') ?? ''
  // 安装器只由绑定回环地址的本机开发命令启用，现有部署不能通过这个入口切库。
  if (process.env.APP_ENABLE_LOCAL_SETUP !== 'true' || process.env.NODE_ENV !== 'development' ||
      process.env.LOCAL_DATABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !/^127\.0\.0\.1:\d+$/.test(host) || origin !== `http://${host}`) {
    return NextResponse.json({ error: '请从本机安装入口保存配置。' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const { url, publicKey, serverKey } = body ?? {}
  if (typeof url !== 'string' || !validHostedProject(url) ||
      typeof publicKey !== 'string' || typeof serverKey !== 'string' ||
      !validPublicKey(publicKey) || !validServerKey(serverKey)) {
    return NextResponse.json({ error: '请核对项目网址、前端公钥和服务端密钥。' }, { status: 400 })
  }

  const workspace = process.env.DEFAULT_TENANT_SLUG || 'workspace'
  if (!/^[a-z0-9-]{1,63}$/.test(workspace)) {
    return NextResponse.json({ error: '部署中的工作区标识格式不正确。' }, { status: 409 })
  }

  try {
    const auth = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: publicKey }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
    if (!auth.ok) return NextResponse.json({ error: '前端公钥无法连接该项目。' }, { status: 422 })

    const client = createClient(url, serverKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) }) },
    })
    const { data: tenant, error } = await client.from('tenant').select('id')
      .eq('slug', workspace).eq('status', 'active').maybeSingle()
    if (error || !tenant) {
      return NextResponse.json({ error: `找不到工作区「${workspace}」。请应用迁移、初始化工作区，并核对服务端密钥。` }, { status: 422 })
    }
    const { data: members, error: memberError } = await client.from('membership').select('id')
      .eq('tenant_id', tenant.id).eq('role', 'admin').eq('status', 'active').limit(1)
    if (memberError || !members?.length) {
      return NextResponse.json({ error: '请先为工作区创建首位管理员，并核对服务端密钥。' }, { status: 422 })
    }
  } catch {
    return NextResponse.json({ error: '无法验证连接，请检查项目状态与网络。' }, { status: 502 })
  }

  const file = join(process.cwd(), '.env.local')
  let handle
  try {
    handle = await open(file, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return NextResponse.json({ error: '本机已有 .env.local，请在部署环境中更新。' }, { status: 409 })
    }
    return NextResponse.json({ error: '应用目录不可写，配置未保存。' }, { status: 500 })
  }
  try {
    await handle.writeFile([
      'NEXT_PUBLIC_LOCAL_AUTH=false',
      `NEXT_PUBLIC_SUPABASE_URL=${url}`,
      `NEXT_PUBLIC_SUPABASE_ANON_KEY=${publicKey}`,
      `SUPABASE_SERVICE_ROLE_KEY=${serverKey}`,
      `DEFAULT_TENANT_SLUG=${workspace}`,
      `CREDENTIAL_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
      `APP_BASE_URL=${origin}`,
      '',
    ].join('\n'))
    await handle.close()
  } catch {
    await handle.close().catch(() => {})
    await unlink(file).catch(() => {})
    return NextResponse.json({ error: '保存失败，请检查应用目录。' }, { status: 500 })
  }
  return NextResponse.json({ saved: true }, { headers: { 'Cache-Control': 'no-store' } })
}
