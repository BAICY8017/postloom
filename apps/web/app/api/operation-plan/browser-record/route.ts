import {NextResponse} from 'next/server'
import {getCurrentUser,createSupabaseAdmin,writeAudit} from '@/lib/supabase/server'
import {browserPublicationUrl} from '@/lib/browser-publication-url'
import {invalidate} from '@/lib/cache'
import {refreshContentPublishStatus} from '@/lib/publish-status'
export const dynamic='force-dynamic'
const UUID=/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i
export async function GET(req:Request){
 const user=await getCurrentUser();if(!user?.tenantId)return NextResponse.json({error:'未登录'},{status:401})
 const id=new URL(req.url).searchParams.get('item_id');if(!id||!UUID.test(id))return NextResponse.json({error:'请选择原排期'},{status:400})
 const db=createSupabaseAdmin(),tenant=user.tenantId
 const slot=await db.from('operation_plan_item').select('platform,content_id').eq('tenant_id',tenant).eq('id',id).maybeSingle()
 if(slot.error)return NextResponse.json({error:'排期读取失败'},{status:503})
 if(!slot.data?.content_id||!['facebook','instagram','threads','x'].includes(slot.data.platform))return NextResponse.json({error:'请先关联本平台原稿'},{status:409})
 const specs=await db.from('platform_spec').select('id').eq('platform',slot.data.platform)
 if(specs.error)return NextResponse.json({error:'平台读取失败'},{status:503})
 const accounts=await db.from('social_account').select('id,name,handle').eq('tenant_id',tenant).in('spec_id',(specs.data||[]).map(s=>s.id)).eq('enabled',true)
 if(accounts.error)return NextResponse.json({error:'账号读取失败'},{status:503})
 return NextResponse.json({accounts:accounts.data||[]})
}
export async function POST(req:Request){
 const user=await getCurrentUser();if(!user?.tenantId)return NextResponse.json({error:'未登录'},{status:401})
 const b=await req.json().catch(()=>null)
 if(!b||!UUID.test(b.item_id||'')||!UUID.test(b.account_id||'')||b.confirmed!==true||typeof b.evidence!=='string'||b.evidence.trim().length<15||b.evidence.length>2000)return NextResponse.json({error:'请核对原帖、账号、图片及正文，并填写核验依据'},{status:400})
 const db=createSupabaseAdmin(),tenant=user.tenantId,now=new Date().toISOString()
 const slot=await db.from('operation_plan_item').select('id,content_id,platform,planned_at,task_id,updated_at').eq('tenant_id',tenant).eq('id',b.item_id).maybeSingle()
 if(slot.error)return NextResponse.json({error:'原排期读取失败'},{status:503})
 if(!slot.data?.content_id)return NextResponse.json({error:'请先关联原稿，不能另建重复内容'},{status:409})
 const s=slot.data,url=browserPublicationUrl(s.platform,b.url)
 if(!url)return NextResponse.json({error:'请填写对应平台完整公开原帖链接，不能使用主页、草稿或短链接'},{status:400})
 const account=await db.from('social_account').select('id,spec_id,handle').eq('tenant_id',tenant).eq('id',b.account_id).eq('enabled',true).maybeSingle()
 if(account.error)return NextResponse.json({error:'账号读取失败'},{status:503})
 const spec=account.data?await db.from('platform_spec').select('platform').eq('id',account.data.spec_id).maybeSingle():null
 if(!account.data||spec?.error||spec?.data?.platform!==s.platform)return NextResponse.json({error:'账号与原排期平台不一致'},{status:409})
 // 登记不验证网络公开性：必须保留运营核验依据，并明确人工来源。
 const previous=await db.from('publish_task').select('id,status,published_url,postiz_status,postiz_post_id,closed_at').eq('tenant_id',tenant).eq('content_id',s.content_id).eq('account_id',b.account_id).maybeSingle()
 if(previous.error)return NextResponse.json({error:'原任务读取失败'},{status:503})
 let task=previous.data
 if(task&&(task.status!=='published'||task.postiz_status||task.postiz_post_id||task.closed_at||browserPublicationUrl(s.platform,task.published_url)!==url))return NextResponse.json({error:'已有原任务，请到发布详情核对；本入口不会覆盖失败、排队、未知或其他原帖'},{status:409})
 const duplicate=await db.from('publish_task').select('id').eq('tenant_id',tenant).eq('published_url',url).limit(2)
 if(duplicate.error)return NextResponse.json({error:'重复记录核对失败'},{status:503})
 if((duplicate.data||[]).some(t=>t.id!==task?.id))return NextResponse.json({error:'这条原帖已有登记，请关联原任务，不要重复计数'},{status:409})
 if(s.task_id&&s.task_id!==task?.id)return NextResponse.json({error:'排期已有明确关联任务，请沿用原记录'},{status:409})
 if(!task){
  const saved=await db.from('publish_task').insert({tenant_id:tenant,content_id:s.content_id,account_id:b.account_id,status:'published',published_url:url,scheduled_at:s.planned_at,created_by:user.id,note:'浏览器人工核验登记；未上传、未调用发布接口。观察时间：'+now+'。原始发布时间未记录。依据：'+b.evidence.trim()}).select('id,status,published_url,postiz_status,postiz_post_id,closed_at').single()
  if(saved.error)return NextResponse.json({error:'登记结果未确认，请刷新原任务后重试；不会重新发布'},{status:409})
  task=saved.data
 }
 // 任务有内容+账号唯一约束；中断后重试只补关联，不创建第二条，也不调用发布服务。
 const linked=await db.from('operation_plan_item').update({task_id:task.id,updated_at:now}).eq('tenant_id',tenant).eq('id',s.id).eq('content_id',s.content_id).eq('updated_at',s.updated_at).select('id').maybeSingle()
 if(linked.error||!linked.data)return NextResponse.json({error:'原帖登记已保存，排期关联待核对；请刷新后沿用原记录'},{status:409})
 await writeAudit({tenantId:tenant,userId:user.id,action:'record_browser_publication',entityType:'publish_task',entityId:task.id,after:{source:'browser_operator_verified',url,observed_at:now,evidence:b.evidence.trim(),item_id:s.id}})
 await refreshContentPublishStatus(tenant,s.content_id)
 invalidate('dashboard:'+tenant+':')
 return NextResponse.json({ok:true,task_id:task.id,message:'已登记人工核验原帖并关联排期；未调用发布服务。'})
}
