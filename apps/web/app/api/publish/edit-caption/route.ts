import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { normalizeHashtags } from '@/lib/hashtags'
import { assertOutputLanguage, assertLocalizedFields } from '@/lib/ai/output-language'
import { contentLanguage } from '@/lib/content-language'

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({error:'未登录'}, {status:401})
  const body = await req.json().catch(() => null)
  if (!body || typeof body.task_id !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.task_id) || typeof body.caption !== 'string' || body.caption.length > 10000 || !body.caption.trim() || !Array.isArray(body.hashtags) || body.hashtags.some((v: unknown) => typeof v !== 'string') || body.hashtags.length > 20) return NextResponse.json({error:'正文或标签无效'}, {status:400})
  const admin = createSupabaseAdmin()
  const {data: task} = await admin.from('publish_task').select('content_id,account_id').eq('tenant_id',user.tenantId).eq('id',body.task_id).maybeSingle()
  if (!task) return NextResponse.json({error:'任务不存在'}, {status:404})
  const [{data:item},{data:account}] = await Promise.all([
    admin.from('content_item').select('gen_mode,source_language').eq('tenant_id',user.tenantId).eq('id',task.content_id).maybeSingle(),
    admin.from('social_account').select('language').eq('tenant_id',user.tenantId).eq('id',task.account_id).maybeSingle(),
  ])
  if (!item || !account) return NextResponse.json({error:'内容或账号不存在'}, {status:404})
  const tags = normalizeHashtags(body.hashtags,20)
  try { const language=contentLanguage(item,account.language); assertOutputLanguage(body.caption,language); assertLocalizedFields(tags,language) }
  catch (e) { return NextResponse.json({error:e instanceof Error?e.message:'正文语言不正确'}, {status:422}) }
  const {error} = await admin.rpc('edit_unsubmitted_image_caption',{p_tenant:user.tenantId,p_task:body.task_id,p_caption:body.caption.trim(),p_hashtags:tags})
  if (error) return NextResponse.json({error:'保存失败：任务可能已提交或状态变化，请刷新核对'}, {status:409})
  await writeAudit({tenantId:user.tenantId,userId:user.id,action:'edit_unsubmitted_caption',entityType:'publish_task',entityId:body.task_id}).catch(()=>{})
  return NextResponse.json({ok:true})
}
