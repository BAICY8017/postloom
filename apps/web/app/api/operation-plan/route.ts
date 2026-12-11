import { NextResponse } from 'next/server'
import { APP_TIMEZONE, localDate, localIso } from '@/lib/timezone'
import { createSupabaseAdmin, getCurrentUser, writeAudit } from '@/lib/supabase/server'
import { instructionsForDay, PLAN_PLATFORMS, defaultPlanItems, planProgress, summarizePlan, validDay, type PlanItem } from '@/lib/operation-plan'
import { allPublicationTasks, readPublicationSnapshot } from '@/lib/publication-snapshot'
import { mergePublicationRecords, type PublicationRecord } from '@/lib/publication-records'
import { readNativePublicationSnapshot } from '@/lib/native-publication-snapshot'
import { withNativePublications } from '@/lib/native-publications'
export const dynamic = 'force-dynamic'
// 排期条目能选的语言。和界面支持的四种语言对齐；只认中英文时，日语运营的条目保存会被拒。
const PLAN_LANGUAGES: unknown[] = ['zh-CN', 'zh-TW', 'en', 'ja']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const q = new URL(req.url).searchParams, from = q.get('from'), to = q.get('to')
  if (!validDay(from) || !validDay(to) || to < from || Date.parse(to) - Date.parse(from) > 42 * 86400000) return NextResponse.json({ error: '请选择六周以内的日期' }, { status: 400 })
  const overview = q.get('view') === 'overview'
  try {
    const db = createSupabaseAdmin(), tenant = user.tenantId
    const [days, raw, snapshot, native, accounts, specs] = await Promise.all([
      db.from('operation_day').select('*').eq('tenant_id', tenant).gte('plan_date', from).lte('plan_date', to).order('plan_date'),
      allPublicationTasks(tenant), readPublicationSnapshot(tenant), readNativePublicationSnapshot(tenant),
      db.from('social_account').select('id,name,spec_id,language').eq('tenant_id', tenant),
      db.from('platform_spec').select('id,platform'), // 共享字典无租户列。
    ])
    if (days.error || accounts.error || specs.error) throw new Error()
    const ids = (days.data || []).map(d => d.id)
    const slots: PlanItem[] = []
    for (let offset = 0; ids.length; offset += 500) {
      const part = await db.from('operation_plan_item').select('*').eq('tenant_id', tenant)
        .in('plan_id', ids).order('platform').order('ordinal').order('id').range(offset, offset + 499)
      if (part.error) throw new Error()
      slots.push(...part.data)
      if (part.data.length < 500) break
    }
    const platforms = new Map((specs.data || []).map(s => [s.id, s.platform]))
    const accountMap = new Map((accounts.data || []).map(a => [a.id, a]))
    const records = withNativePublications(mergePublicationRecords(raw as PublicationRecord[], snapshot.posts), native).map(t => ({ ...t,
      platform: t.platform || platforms.get(accountMap.get(t.account_id || '')?.spec_id || '') || '',
      account_name: t.account_name || accountMap.get(t.account_id || '')?.name || '' }))
    const history = records.flatMap(task => {
      // 优先原计划时间，其次公开记录或建任务时间。
      const at = task.scheduled_at || task.published_at || task.native_published_at || task.source_published_at || task.created_at
      if (!at || !Number.isFinite(Date.parse(at))) return []
      const date = localDate(new Date(at))
      return date >= from && date <= to ? [{ task, at, date }] : []
    })
    const contents: Array<{id:string;title:string;gen_mode:string;source_language:string}> = []
    if (overview) {
      // 工作台没有成品选择器，只补当日历史卡片的标题。
      const contentIds = [...new Set(history.map(({ task }) => task.content_id).filter((id): id is string => !!id))]
      for (let offset = 0; offset < contentIds.length; offset += 200) {
        const part = await db.from('content_item').select('id,title,gen_mode,source_language').eq('tenant_id', tenant)
          .is('workspace_archived_at', null).in('id', contentIds.slice(offset, offset + 200))
        if (part.error) throw new Error()
        contents.push(...part.data)
      }
    } else {
      for (let offset = 0; ; offset += 500) {
        const part = await db.from('content_item').select('id,title,gen_mode,source_language').eq('tenant_id', tenant)
          .is('workspace_archived_at', null).order('created_at', { ascending: false }).order('id').range(offset, offset + 499)
        if (part.error) throw new Error()
        contents.push(...part.data)
        if (part.data.length < 500) break
      }
    }
    const titles = new Map(contents.map(c => [c.id, c.title]))
    const byTask = new Map<string, PublicationRecord[]>()
    const byContentPlatform = new Map<string, PublicationRecord[]>()
    for (const task of records) {
      task.content_title = titles.get(task.content_id || '') || task.content_title || '未命名内容'
      const exact = byTask.get(task.id) ?? []
      exact.push(task)
      byTask.set(task.id, exact)
      if (task.content_id) {
        const key = `${task.content_id}|${task.platform}`
        const matches = byContentPlatform.get(key) ?? []
        matches.push(task)
        byContentPlatform.set(key, matches)
      }
    }
    const items: Array<PlanItem & {historical?:boolean;progress:ReturnType<typeof planProgress>}> = slots.map(s => {
      const candidates = s.task_id ? byTask.get(s.task_id) : byContentPlatform.get(`${s.content_id}|${s.platform}`)
      return { ...s, progress: planProgress(s, candidates ?? []) }
    })
    const linked = new Set<string>()
    const linkedContent = new Set<string>()
    for (let offset=0;history.length;offset+=500) {
      const part=await db.from('operation_plan_item').select('task_id,content_id,platform').eq('tenant_id',tenant).order('id').range(offset,offset+499)
      if(part.error)throw new Error()
      for(const slot of part.data||[]) {if(slot.task_id)linked.add(slot.task_id);if(slot.content_id)linkedContent.add(`${slot.content_id}|${slot.platform}`)}
      if((part.data||[]).length<500)break
    }
    const dayRows: Array<Record<string,unknown>> = [...days.data||[]]
    for (const { task, at, date } of history) {
      if(linked.has(task.id)||task.content_id&&linkedContent.has(`${task.content_id}|${task.platform}`))continue
      // 历史没有交办计划，不倒推配额。
      let day=dayRows.find(d=>d.plan_date===date)
      if(!day){day={id:`history-${date}`,plan_date:date,created_at:at,history_only:true,instructions:'历史原记录恢复视图，没有预设目标；只显示真实已有任务。按原计划时间优先归日，缺失时按公开记录或建任务时间显示，不推测当时交办配额。'};dayRows.push(day)}
      const platform=task.platform||'';if(!PLAN_PLATFORMS.includes(platform as typeof PLAN_PLATFORMS[number]))continue
      const slot:PlanItem={id:`history-${task.id}`,plan_id:String(day.id),platform,ordinal:items.filter(i=>i.plan_id===day!.id&&i.platform===platform).length+1,
        language:String(accountMap.get(task.account_id||'')?.language||'zh-TW'),destination:'历史记录',topic:task.content_title||'历史内容',
        note:`恢复自原发布记录；日期依据：${task.scheduled_at?'原计划时间':task.published_at||task.native_published_at||task.source_published_at?'公开记录时间':'建立任务时间（原始发布时间未记录）'}。未新建或重发。`,
        goal:platform==='tiktok'?'inbox':'public',planned_at:at,content_id:task.content_id,task_id:task.id,updated_at:task.created_at}
      items.push({...slot,historical:true,progress:planProgress(slot,byTask.get(task.id) ?? [])})
    }
    const result = { days: dayRows.sort((a,b)=>String(a.plan_date).localeCompare(String(b.plan_date))).map(d => {const summary=summarizePlan(items.filter(i => i.plan_id === d.id));return {...d,summary:{...summary,planned:items.filter(i=>i.plan_id===d.id&&!i.historical).length,history:items.filter(i=>i.plan_id===d.id&&i.historical).length,remaining:summary.remaining-items.filter(i=>i.plan_id===d.id&&i.historical&&i.progress.state==='closed').length}}}), items, contents,
      tasks: overview ? undefined : records.filter(t => !t.external_record).map(t => ({ id:t.id, content_id:t.content_id, platform:t.platform, account_name:t.account_name, title:t.content_title })),
      synchronization: { checked_at: snapshot.synced_at, error: snapshot.error }, timezone: APP_TIMEZONE }
    // 工作台只需要完成情况和继续入口，不携带成品选择字典、备注或完整发布任务。
    if(overview)return NextResponse.json({...result,contents:undefined,items:items.map(i=>({id:i.id,plan_id:i.plan_id,platform:i.platform,ordinal:i.ordinal,topic:i.topic,destination:i.destination,planned_at:i.planned_at,content_id:i.content_id,historical:i.historical,progress:{done:i.progress.done,state:i.progress.state,label:i.progress.label,task:i.progress.task?{id:i.progress.task.id}:null}}))})
    return NextResponse.json(result)
  } catch { return NextResponse.json({ error: '每日排期读取失败，请重试；未将失败显示为零完成。' }, { status: 503 }) }
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const b = await req.json().catch(() => null)
  if (!b) return NextResponse.json({ error: '请求格式不正确' }, { status: 400 })
  const db = createSupabaseAdmin()
  if (b.action === 'start_content') {
    if (typeof b.id !== 'string' || !UUID.test(b.id)) return NextResponse.json({ error: '缺少计划编号' }, { status: 400 })
    const { data: slot } = await db.from('operation_plan_item').select('id,topic,content_id').eq('tenant_id',user.tenantId).eq('id',b.id).maybeSingle()
    if (!slot?.topic?.trim()) return NextResponse.json({error:'请先保存具体选题，再开始制作'},{status:400})
    const result = await db.rpc('start_operation_content', {p_tenant:user.tenantId,p_user:user.id,p_item:b.id})
    if (result.error) return NextResponse.json({ error: '建立关联草稿失败，请刷新查看后重试' }, { status: 503 })
    await writeAudit({tenantId:user.tenantId,userId:user.id,action:'start_operation_content',entityType:'operation_plan_item',entityId:b.id,after:{content_id:result.data}})
    return NextResponse.json({content_id:result.data})
  }
  if (b.action === 'add_item') {
    if (!validDay(b.day) || !PLAN_PLATFORMS.includes(b.platform) || !PLAN_LANGUAGES.includes(b.language) || typeof b.request_id !== 'string' || !UUID.test(b.request_id)) return NextResponse.json({error:'追加任务信息不完整'},{status:400})
    const {data: day} = await db.from('operation_day').select('id').eq('tenant_id',user.tenantId).eq('plan_date',b.day).maybeSingle()
    if (!day) return NextResponse.json({error:'请先建立当天常规计划'},{status:409})
    const {data: previous} = await db.from('operation_plan_item').select('id').eq('tenant_id',user.tenantId).eq('id',b.request_id).maybeSingle()
    if(previous)return NextResponse.json({id:previous.id})
    const {data: rows,error} = await db.from('operation_plan_item').select('ordinal').eq('tenant_id',user.tenantId).eq('plan_id',day.id).eq('platform',b.platform).order('ordinal',{ascending:false}).limit(1)
    if(error)return NextResponse.json({error:'读取任务序号失败'},{status:503})
    const next=(rows?.[0]?.ordinal||0)+1
    if(next>50)return NextResponse.json({error:'该平台当天任务已达50条，请核对是否重复'},{status:400})
    const result=await db.from('operation_plan_item').insert({id:b.request_id,tenant_id:user.tenantId,plan_id:day.id,platform:b.platform,ordinal:next,language:b.language,destination:'',topic:'',note:'当日另行交办；先填写主题并核对历史重复。',goal:b.platform==='tiktok'?'inbox':'public',planned_at:localIso(b.day,'20:30')}).select('id').single()
    if(result.error)return NextResponse.json({error:'追加未确认，请刷新查看后重试'},{status:409})
    await writeAudit({tenantId:user.tenantId,userId:user.id,action:'add_operation_item',entityType:'operation_plan_item',entityId:result.data.id,after:{day:b.day,platform:b.platform}})
    return NextResponse.json({id:result.data.id})
  }
  if (!validDay(b.day)) return NextResponse.json({ error: '日期不正确' }, { status: 400 })
  if(!defaultPlanItems(b.day).length)return NextResponse.json({error:'该日期尚未配置执行计划，请先确认任务要求'},{status:409})
  const result = await db.rpc('ensure_operation_day', { p_tenant:user.tenantId, p_user:user.id, p_day:b.day, p_instructions:instructionsForDay(b.day), p_items:defaultPlanItems(b.day) })
  if (result.error) return NextResponse.json({ error: '建立每日计划失败，请重试' }, { status: 503 })
  await writeAudit({tenantId:user.tenantId,userId:user.id,action:'ensure_operation_day',entityType:'operation_day',entityId:result.data,after:{day:b.day}})
  return NextResponse.json({ id:result.data })
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const b = await req.json().catch(() => null)
  if (!b || typeof b.id !== 'string' || !UUID.test(b.id) || typeof b.updated_at !== 'string') return NextResponse.json({error:'请刷新计划后再保存'},{status:400})
  const db = createSupabaseAdmin(), tenant = user.tenantId
  const {data: old,error} = await db.from('operation_plan_item').select('*').eq('tenant_id',tenant).eq('id',b.id).maybeSingle()
  if (error || !old) return NextResponse.json({error:'计划不存在'},{status:404})
  const patch: Record<string,unknown> = {updated_at:new Date().toISOString()}
  for (const [key,max] of [['topic',180],['note',4000],['destination',80]] as const) {
    if (key in b) { if (typeof b[key] !== 'string' || b[key].length > max) return NextResponse.json({error:'选题或备注过长'},{status:400}); patch[key]=b[key].trim() }
  }
  if ('language' in b) {if (!PLAN_LANGUAGES.includes(b.language)) return NextResponse.json({error:'语言不正确'},{status:400});patch.language=b.language}
  if ('planned_at' in b) {if (typeof b.planned_at !== 'string' || !Number.isFinite(Date.parse(b.planned_at))) return NextResponse.json({error:'计划时间不正确'},{status:400});patch.planned_at=new Date(b.planned_at).toISOString()}
  if ('content_id' in b || 'task_id' in b) {
    if (b.content_id && (typeof b.content_id !== 'string' || !UUID.test(b.content_id)) || b.task_id && (typeof b.task_id !== 'string' || !UUID.test(b.task_id))) return NextResponse.json({error:'关联编号不正确'},{status:400})
    if (old.task_id) return NextResponse.json({error:'已明确关联发布任务，不能改绑；请沿用原任务处理'},{status:409})
    let content = b.content_id || null
    if (b.task_id) {
      const {data: task} = await db.from('publish_task').select('id,content_id,account_id').eq('tenant_id',tenant).eq('id',b.task_id).maybeSingle()
      if (!task) return NextResponse.json({error:'发布任务不存在'},{status:404})
      const {data: account} = await db.from('social_account').select('spec_id').eq('tenant_id',tenant).eq('id',task.account_id).maybeSingle()
      const {data: spec} = await db.from('platform_spec').select('platform').eq('id',account?.spec_id).maybeSingle() // 共享字典。
      if (spec?.platform !== old.platform || content && content !== task.content_id) return NextResponse.json({error:'任务平台或内容不符'},{status:400})
      patch.task_id = b.task_id; content = task.content_id
    }
    if (content) {
      const {data: found} = await db.from('content_item').select('id').eq('tenant_id',tenant).eq('id',content).maybeSingle()
      if (!found) return NextResponse.json({error:'内容不存在'},{status:404})
    }
    // 已关联成品不能悄悄换稿，避免已交付结果被另一篇覆盖。
    if (old.content_id && old.content_id !== content) {
      if (b.correct_association !== true || !b.task_id || !content) return NextResponse.json({error:'已有内容关联，不能替换；请沿用原稿'},{status:409})
      // 只纠正尚无本平台任务的误选成品；任何旧任务存在时仍必须沿用，不能隐藏失败或已发记录。
      const [previous, accounts, specs] = await Promise.all([
        db.from('publish_task').select('account_id').eq('tenant_id',tenant).eq('content_id',old.content_id),
        db.from('social_account').select('id,spec_id').eq('tenant_id',tenant),
        db.from('platform_spec').select('id,platform'), // 全局字典。
      ])
      if (previous.error || accounts.error || specs.error) return NextResponse.json({error:'无法核对原任务，暂不能纠正'},{status:503})
      const matchingAccounts = new Set((accounts.data||[]).filter(a=>(specs.data||[]).some(s=>s.id===a.spec_id&&s.platform===old.platform)).map(a=>a.id))
      if ((previous.data||[]).some(t=>matchingAccounts.has(t.account_id))) return NextResponse.json({error:'原成品已有本平台任务，请沿用原任务，不能改绑'},{status:409})
    }
    patch.content_id=content
  }
  const saved = await db.from('operation_plan_item').update(patch).eq('tenant_id',tenant).eq('id',b.id).eq('updated_at',b.updated_at).select('id').maybeSingle()
  if (saved.error) return NextResponse.json({error:saved.error.code === '23505' ? '同一内容或任务已经计入另一条计划，不能重复计数' : '保存失败，请重试'},{status:409})
  if (!saved.data) return NextResponse.json({error:'计划已被更新，请刷新后再编辑'},{status:409})
  await writeAudit({tenantId:tenant,userId:user.id,action:b.correct_association?'correct_operation_association':'update_operation_plan',entityType:'operation_plan_item',entityId:b.id,after:{...patch,previous_association:{content_id:old.content_id,task_id:old.task_id}}})
  return NextResponse.json({ok:true})
}
