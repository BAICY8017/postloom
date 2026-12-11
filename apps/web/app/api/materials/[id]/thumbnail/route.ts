import { NextResponse } from 'next/server'
import { getCurrentUser,createSupabaseAdmin } from '@/lib/supabase/server'
import { materialThumbnail,thumbnailIdentity } from '@/lib/materials/thumbnail'
export const dynamic='force-dynamic'
export async function GET(req:Request,ctx:{params:Promise<{id:string}>}){
  const user=await getCurrentUser()
  if(!user?.tenantId)return NextResponse.json({error:'未登录'},{status:401})
  const {id}=await ctx.params
  if(!/^[0-9a-f-]{36}$/i.test(id))return NextResponse.json({error:'素材编号不正确'},{status:400})
  const {data:m,error}=await createSupabaseAdmin().from('asset_material').select('id,kind,storage_key').eq('tenant_id',user.tenantId).eq('id',id).maybeSingle()
  if(error)return NextResponse.json({error:'读取预览失败'},{status:503})
  if(!m||m.kind!=='image')return NextResponse.json({error:'图片不存在'},{status:404})
  const etag='"'+thumbnailIdentity(user.tenantId,id,m.storage_key)+'"'
  // Cookie参与浏览器缓存分区；304也必须先鉴权和检查素材租户，私有原图不变公开。
  const headers={'Cache-Control':'private, max-age=3600','Vary':'Cookie','ETag':etag,'X-Content-Type-Options':'nosniff'}
  if(req.headers.get('if-none-match')===etag)return new Response(null,{status:304,headers})
  try{const data=await materialThumbnail(user.tenantId,id,m.storage_key);return new Response(new Uint8Array(data),{headers:{...headers,'Content-Type':'image/webp','Content-Length':String(data.length)}})}
  catch{return NextResponse.json({error:'缩略图暂不可用，请打开素材详情查看原图'},{status:503,headers:{'Cache-Control':'no-store'}})}
}
