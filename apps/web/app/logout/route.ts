import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServer } from '@/lib/supabase/server'
import { usesLocalDatabase } from '@/lib/local-database'
import { LOCAL_SESSION_COOKIE, logoutLocal } from '@/lib/local-auth'

export async function GET(req: NextRequest) {
  if(usesLocalDatabase()){
    await logoutLocal(req.cookies.get(LOCAL_SESSION_COOKIE)?.value)
    const response=NextResponse.redirect(new URL('/login',req.url),303)
    response.cookies.set(LOCAL_SESSION_COOKIE,'',{path:'/',maxAge:0,httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production'})
    return response
  }
  const supabase = await createSupabaseServer()
  await supabase.auth.signOut()
  return NextResponse.redirect(new URL('/login', req.url), 303)
}
