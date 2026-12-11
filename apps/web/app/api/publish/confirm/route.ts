import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { tikTokPublicUrl, xPublicUrl, youtubePublicUrl } from '@/lib/publish-confirmation'
import { invalidate } from '@/lib/cache'

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (!body || typeof body.task_id !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.task_id)) return NextResponse.json({ error: '请选择发布任务' }, { status: 400 })
  const browser = body.source === 'browser'
  const studio = body.source === 'youtube_studio'
  if (body.source && !['mobile', 'browser', 'youtube_studio'].includes(body.source)) return NextResponse.json({error:'发布来源不支持'}, {status:400})
  const url = studio ? youtubePublicUrl(body.url) : browser ? xPublicUrl(body.url) : tikTokPublicUrl(body.url)
  if (studio && !url) return NextResponse.json({error:'请粘贴已核对的 YouTube 视频链接'}, {status:400})
  if (browser && !url) return NextResponse.json({error:'请粘贴已核对的完整 X 原帖链接：https://x.com/账号/status/帖子编号'}, {status:400})
  if (!url) return NextResponse.json({ error: '请打开已发布视频，复制完整的 https://www.tiktok.com/@用户名/video/视频编号 链接；收件匣和短链接不能用作公开记录。' }, { status: 400 })
  const admin = createSupabaseAdmin()
  const { data: task, error } = await admin.from('publish_task').select('account_id, postiz_post_id, postiz_status, manual_confirmed_at, closed_at')
    .eq('tenant_id', user.tenantId).eq('id', body.task_id).maybeSingle()
  if (error) return NextResponse.json({ error: '任务读取失败，请重试' }, { status: 503 })
  if (!task) return NextResponse.json({ error: '任务不存在' }, { status: 404 })
  const { data: account, error: accountError } = await admin.from('social_account').select('spec_id')
    .eq('tenant_id', user.tenantId).eq('id', task.account_id).maybeSingle()
  if (accountError) return NextResponse.json({ error: '账号读取失败，请重试' }, { status: 503 })
  // 共享平台字典没有 tenant_id；账号归属已在上一条查询中检查。
  const { data: spec } = account ? await admin.from('platform_spec').select('platform').eq('id', account.spec_id).maybeSingle() : { data: null }
  const expectedState = browser || studio ? 'failed' : 'inbox'
  if (task.closed_at || spec?.platform !== (studio ? 'youtube' : browser ? 'x' : 'tiktok') || !task.postiz_post_id || task.postiz_status !== expectedState) return NextResponse.json({ error: '仅支持对应平台已确认失败或收件匣送达且未结案的任务；处理中或未知结果请先核对。' }, { status: 409 })
  const now = new Date().toISOString()
  let update = admin.from('publish_task').update({ manual_published_url: url, manual_confirmed_at: now,
    manual_confirmed_by: user.id, manual_confirmed_username: user.email?.split('@')[0] || '运营人员', updated_at: now })
    .eq('tenant_id', user.tenantId).eq('id', body.task_id).eq('postiz_post_id', task.postiz_post_id).eq('postiz_status', expectedState).is('closed_at',null)
  update = task.manual_confirmed_at ? update.eq('manual_confirmed_at', task.manual_confirmed_at) : update.is('manual_confirmed_at', null)
  const result = await update.select('id').maybeSingle()
  if (result.error) return NextResponse.json({ error: '确认保存失败，请重试' }, { status: 503 })
  if (!result.data) return NextResponse.json({ error: '任务状态刚刚变化，请刷新后再确认' }, { status: 409 })
  invalidate(`dashboard:${user.tenantId}:`)
  await writeAudit({tenantId:user.tenantId,userId:user.id,action:studio?'confirm_youtube_studio_publish':browser?'confirm_browser_publish':'confirm_mobile_publish',entityType:'publish_task',entityId:body.task_id,after:{public_url:url,source:studio?'youtube_studio':browser?'browser':'mobile'}}).catch(()=>{})
  return NextResponse.json({ ok: true, confirmation: {manual_published_url:url,manual_confirmed_at:now,manual_confirmed_username:user.email?.split('@')[0] || '运营人员'}, message: '已记录人工确认；平台接口结果保留，内容列表和总看板同步展示。' })
}

/** 撤销的只是人工登记，不删除视频、不撤回外部任务，也不抹掉平台交付结果。 */
export async function DELETE(req:Request) {
  const user=await getCurrentUser()
  if(!user?.tenantId)return NextResponse.json({error:'未登录'},{status:401})
  const id=new URL(req.url).searchParams.get('task_id')
  if(!id||!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))return NextResponse.json({error:'请选择发布任务'},{status:400})
  const {data,error}=await createSupabaseAdmin().from('publish_task').update({manual_published_url:null,manual_confirmed_at:null,manual_confirmed_by:null,manual_confirmed_username:null,updated_at:new Date().toISOString()})
    .eq('tenant_id',user.tenantId).eq('id',id).in('postiz_status',['inbox','failed']).not('manual_confirmed_at','is',null).select('id').maybeSingle()
  if(error)return NextResponse.json({error:'撤销登记失败，请重试'},{status:503})
  if(!data)return NextResponse.json({error:'任务不存在或状态已变化，请刷新核对'},{status:409})
  invalidate(`dashboard:${user.tenantId}:`)
  await writeAudit({tenantId:user.tenantId,userId:user.id,action:'revoke_manual_confirmation',entityType:'publish_task',entityId:id}).catch(()=>{})
  return NextResponse.json({ok:true})
}
