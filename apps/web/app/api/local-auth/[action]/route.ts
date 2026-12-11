import { NextRequest, NextResponse } from 'next/server'
import {createHmac} from 'node:crypto'
import { usesLocalDatabase } from '@/lib/local-database'
import { LOCAL_SESSION_COOKIE, readLocalSession, loginLocal, logoutLocal, setLocalPassword, exchangeLocalRecovery, finishLocalRecovery,consumeLocalRate } from '@/lib/local-auth'

export const dynamic='force-dynamic'
function reply(body:unknown,status=200){return NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}})}
export async function GET(req:NextRequest){
  if(!usesLocalDatabase())return reply({error:'接口不可用'},404)
  try{const user=await readLocalSession(req.cookies.get(LOCAL_SESSION_COOKIE)?.value);return reply({user:user?{id:user.id,email:user.email}:null})}
  catch{return reply({error:'账号服务暂时不可用'},503)}
}
export async function POST(req:NextRequest,context:{params:Promise<{action:string}>}){
  if(!usesLocalDatabase())return reply({error:'接口不可用'},404)
  // 所有浏览器写操作校验同源，凭据不会被跨站表单或脚本提交。
  const origin=process.env.APP_BASE_URL||req.nextUrl.origin
  if(req.headers.get('origin')!==new URL(origin).origin)return reply({error:'请求来源不正确'},403)
  if(Number(req.headers.get('content-length')||0)>8192)return reply({error:'请求过大'},413)
  const reader=req.body?.getReader(),chunks:Uint8Array[]=[];let size=0
  if(reader){try{while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>8192){await reader.cancel();return reply({error:'请求过大'},413)}chunks.push(chunk.value)}}catch{return reply({error:'请求读取失败'},400)}}
  const text=Buffer.concat(chunks).toString('utf8')
  let body:Record<string,unknown>
  try{body=JSON.parse(text);if(!body||typeof body!=='object')throw Error()}catch{return reply({error:'请求格式不正确'},400)}
  const {action}=await context.params,token=req.cookies.get(LOCAL_SESSION_COOKIE)?.value
  try{
    const seed=process.env.CREDENTIAL_ENCRYPTION_KEY
    if(!seed)throw Error('本地认证限流配置不完整')
    // 来源 IP 取 X-Forwarded-For 的最后一段，也就是离应用最近的那层反向代理写入的值。
    // 前提是反向代理必须覆盖（或至少追加）这个头：应用若直接暴露、或代理原样透传客户端带来的头，
    // 客户端就能随意伪造来源，按来源的限速全部失效。所以登录另有一层不看来源的账号总量上限兜底。
    const ip=(req.headers.get('x-forwarded-for')||'unknown').split(',').at(-1)!.trim()
    const rate=createHmac('sha256',seed).update(new Date().toISOString().slice(0,10)+'|'+ip).digest('hex')
    await consumeLocalRate('browser:'+rate,120)
    if(action==='login'){
      if(typeof body.email!=='string'||body.email.length>254||typeof body.password!=='string'||body.password.length>128)return reply({error:'账号或密码不正确'},400)
      // 限速键是「邮箱+来源」，成功后清零；只按邮箱计数会让知道邮箱的人持续锁住账号。详见 loginLocal。
      const session=await loginLocal(body.email,body.password,ip)
      const res=reply({ok:true});res.cookies.set(LOCAL_SESSION_COOKIE,session,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',maxAge:7*86400});return res
    }
    if(action==='logout'){
      await logoutLocal(token);const res=reply({ok:true});res.cookies.set(LOCAL_SESSION_COOKIE,'',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',maxAge:0});return res
    }
    if(action==='verify-recovery'&&typeof body.token_hash==='string')return reply(await exchangeLocalRecovery(body.token_hash))
    if(action==='recover-password'&&typeof body.proof==='string'&&typeof body.password==='string'){
      await finishLocalRecovery(body.proof,body.password);return reply({ok:true})
    }
    if(action==='password'&&typeof body.password==='string'){
      const user=await readLocalSession(token);if(!user)return reply({error:'请重新登录'},401)
      await setLocalPassword(user.id,user.tenant_id,body.password)
      const res=reply({ok:true});res.cookies.set(LOCAL_SESSION_COOKIE,'',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',maxAge:0});return res
    }
    return reply({error:'请求无效'},400)
  }catch{return reply({error:'操作未完成，请核对账号或链接；请求过于频繁时请稍后重试'},400)}
}
