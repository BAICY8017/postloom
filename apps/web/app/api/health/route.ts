import { NextResponse } from 'next/server'
import { localDatabase,usesLocalDatabase } from '@/lib/local-database'

export const dynamic = 'force-dynamic'

export async function GET() {
  let ready=true
  if(usesLocalDatabase()){
    try{
      await localDatabase().query('SELECT 1')
      const url=process.env.LOCAL_DATABASE_REST_URL,token=process.env.LOCAL_DATABASE_REST_TOKEN,tenant=process.env.LOCAL_TENANT_ID
      if(!url||!token||!tenant)throw Error()
      const response=await fetch(`${url}/tenant?${new URLSearchParams({select:'id',id:`eq.${tenant}`})}`,{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(3000)})
      if(!response.ok||(await response.json()).length!==1)throw Error()
    }catch{ready=false}
  }
  return NextResponse.json({
    status: ready?'ok':'unavailable',
    service: 'postloom',
    version: process.env.APP_VERSION ?? 'dev',
    commit: process.env.GIT_SHA ?? 'local',
    time: new Date().toISOString(),
    ...(usesLocalDatabase()?{database:{mode:'local',ready}}:{}),
  },{status:ready?200:503})
}
