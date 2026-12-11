'use client'

import { useState } from 'react'

import { validHostedProject, validPublicKey, validServerKey } from '@/lib/supabase/connection-input'

export default function SupabaseConnection({ install = false }: { install?: boolean }) {
  const [project, setProject] = useState('')
  const [key, setKey] = useState('')
  const [serverKey, setServerKey] = useState('')
  const [saved, setSaved] = useState(false)
  const [checking, setChecking] = useState(false)
  const [verified, setVerified] = useState(false)
  const [result, setResult] = useState('')
  const url = project.trim().replace(/\/$/, '')
  const publishableKey = key.trim()

  function reset() {
    setVerified(false)
    setResult('')
  }

  async function check() {
    if (!validHostedProject(url)) {
      setResult('请从 Supabase 的 Connect 面板复制项目网址。')
      return
    }
    if (!validPublicKey(publishableKey)) {
      setResult('请填写 Publishable 公钥或旧版 anon 公钥。')
      return
    }
    if (install && !validServerKey(serverKey.trim())) {
      setResult('请填写 Secret 服务端密钥或旧版 service_role 密钥。')
      return
    }
    setChecking(true)
    reset()
    try {
      if (install) {
        const response = await fetch('/api/setup/database', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, publicKey: publishableKey, serverKey: serverKey.trim() }),
        })
        const data = await response.json()
        if (!response.ok) {
          setResult(data.error || '保存失败，请重试。')
          return
        }
        setServerKey('')
        setSaved(true)
        setResult('连接已验证，配置已保存。重启应用后用管理员邮箱登录。')
        return
      }
      // 已经登录的工作区只验证公开连接，当前应用继续使用原数据库。
      const response = await fetch(`${url}/auth/v1/health`, {
        headers: { apikey: publishableKey },
        credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) {
        setResult([401, 403].includes(response.status) ? '项目拒绝了公钥，请核对网址和公钥是否来自同一项目。' : 'Supabase 暂时无法连接，请检查项目状态。')
        return
      }
      setVerified(true)
      setResult('项目网址和公钥验证成功。')
    } catch {
      setResult('无法连接到项目，请检查网址和网络。')
    } finally {
      setChecking(false)
    }
  }

  async function copyConfig() {
    const lines = [
      'NEXT_PUBLIC_LOCAL_AUTH=false',
      `NEXT_PUBLIC_SUPABASE_URL=${url}`,
      `NEXT_PUBLIC_SUPABASE_ANON_KEY=${publishableKey}`,
    ]
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setResult('已复制公开连接配置。')
    } catch {
      setResult('剪贴板不可用，可将上方两项手动填入部署环境。')
    }
  }

  return <form className="supabase-form" onSubmit={event => { event.preventDefault(); void check() }}>
    <p>从 Supabase 项目的 Connect 面板复制这两项。</p>
    <label className="label" htmlFor="supabase-project">项目网址</label>
    <input id="supabase-project" className="input" type="url" placeholder="https://项目编号.supabase.co"
      autoComplete="off" spellCheck={false} required disabled={checking || saved} value={project}
      onChange={event => { setProject(event.target.value); reset() }} />
    <label className="label" htmlFor="supabase-key">前端公钥</label>
    <input id="supabase-key" className="input" placeholder="Publishable key 或 anon key"
      autoComplete="off" spellCheck={false} required disabled={checking || saved} value={key}
      onChange={event => { setKey(event.target.value); reset() }} />
    {install && <>
      <label className="label" htmlFor="supabase-server-key">服务端密钥</label>
      <input id="supabase-server-key" className="input" type="password" placeholder="Secret key 或 service_role key"
        autoComplete="off" required disabled={checking || saved} value={serverKey}
        onChange={event => { setServerKey(event.target.value); reset() }} />
    </>}
    <div className="setup-actions">
      <button className="btn btn-primary" type="submit" disabled={checking || saved}>
        {checking ? '正在验证…' : install ? '测试并保存连接' : '测试连接'}
      </button>
      {verified && <button className="btn" type="button" onClick={() => void copyConfig()}>复制部署配置</button>}
    </div>
    {result && <p role="status">{result}</p>}
    <details>
      <summary>怎样让连接生效？</summary>
      {install
        ? <p>先应用数据库迁移并初始化工作区和管理员。本机安装会把连接写进应用目录的私密 <code>.env.local</code>。保存后结束安装进程，运行 <code>npm run dev</code>。</p>
        : <p>本机首次安装可运行 <code>npm run setup</code>，在安装页验证并保存连接。已有部署换库时，通过部署环境更新配置，并先迁移数据和成员。</p>}
    </details>
  </form>
}
