import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getCurrentUser } from '@/lib/supabase/server'
import { FONT_OPTIONS, titleFontFile, type FontScheme } from '@/lib/font-options'

export async function GET(req: Request, ctx: { params: Promise<{ font: string }> }) {
  const user=await getCurrentUser()
  if(!user?.tenantId) return new Response(null,{status:401})
  const {font}=await ctx.params,lang=new URL(req.url).searchParams.get('lang') || 'zh-CN'
  if(!FONT_OPTIONS.some(f=>f.key===font)||!['zh-CN','zh-TW','ja','en'].includes(lang)) return new Response(null,{status:404})
  try {
    const data=await readFile(path.join(process.cwd(),'assets','fonts',titleFontFile(font as FontScheme,lang)))
    return new Response(new Uint8Array(data),{headers:{'Content-Type':'font/ttf','Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'}})
  } catch { return new Response(null,{status:404}) }
}
