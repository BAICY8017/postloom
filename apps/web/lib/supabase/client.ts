'use client'
import { createBrowserClient } from '@supabase/ssr'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

function localBrowser(isolated=false):SupabaseClient {
  let proof=''
  async function request(action:string,body?:unknown){
    try{
      const response=await fetch(`/api/local-auth/${action}`,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,cache:'no-store'})
      const data=await response.json()
      return response.ok?{data,error:null}:{data:null,error:{message:data.error||'账号服务暂时不可用',status:response.status}}
    }catch{return {data:null,error:{message:'暂时无法连接账号服务',status:503}}}
  }
  return {auth:{
    async getUser(){const result=await request('user');return {data:{user:result.data?.user||null},error:result.error}},
    async signInWithPassword(body:{email:string;password:string}){return request('login',body)},
    async signOut(){if(isolated){proof='';return {error:null}}return request('logout',{})},
    async verifyOtp(body:{token_hash:string}){const result=await request('verify-recovery',body);proof=result.data?.proof||'';return {data:{user:result.data?.user||null,session:proof?{access_token:proof}:null},error:result.error}},
    async updateUser(body:{password:string}){const result=await request(isolated?'recover-password':'password',isolated?{...body,proof}:body);if(isolated&&!result.error)proof='';return result},
  }} as unknown as SupabaseClient
}

export function createSupabaseBrowser() {
  if(process.env.NEXT_PUBLIC_LOCAL_AUTH==='true')return localBrowser()
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  )
}

export function createPasswordInviteClient():SupabaseClient {
  if(process.env.NEXT_PUBLIC_LOCAL_AUTH==='true')return localBrowser(true)
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'password-invite'},
  })
}
