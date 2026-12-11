import { readPublicationSnapshot } from '@/lib/publication-snapshot'
import { localIso, shiftDay, startOfLocalDay } from '@/lib/timezone'
import { mergePublicationRecords, type PublicationRecord } from '@/lib/publication-records'
import {readNativePublicationSnapshot} from '@/lib/native-publication-snapshot'
import {withNativePublications} from '@/lib/native-publications'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignMany } from '@/lib/r2'
import { posterPreferences } from '@/lib/video/preferences'

export const dynamic = 'force-dynamic'

// PostgREST 单次最多返回 1000 行（Supabase 默认 max-rows），超出的部分不报错、直接截断。
// 内容过千后列表和各状态计数会悄悄漏数据，所以总览和归档名单都要翻页取全。
const FETCH_PAGE = 1000
// 两万行的安全上限：防止异常数据或接口不按页返回时无限循环；到这个量级该换成数据库侧分页了。
const FETCH_CAP = 20000
// id 是拼进查询地址的，一个 UUID 约 37 个字符；三百个约 11KB，再多就可能超过代理和网关的地址长度上限。
const ID_BATCH = 300

type PageResult = { data: unknown; error: { message: string } | null }
async function fetchAll(pageOf: (from: number, to: number) => PromiseLike<PageResult>) {
  const rows: Array<Record<string, unknown>> = []
  for (let from = 0; from < FETCH_CAP; from += FETCH_PAGE) {
    const { data, error } = await pageOf(from, from + FETCH_PAGE - 1)
    if (error) return { rows, error }
    const batch = (data ?? []) as Array<Record<string, unknown>>
    rows.push(...batch)
    if (batch.length < FETCH_PAGE) break
  }
  return { rows, error: null }
}

export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const u = new URL(req.url)
  const workflow = u.searchParams.get('workflow')
  const publicationOnly = u.searchParams.get('publication_only') === '1'
  const limit = Number(u.searchParams.get('limit') ?? 50)
  const page = Number(u.searchParams.get('page') ?? 1)
  const search = (u.searchParams.get('q') || '').trim().slice(0, 120)
  const from = u.searchParams.get('from') || '', to = u.searchParams.get('to') || ''
  const validDate = (value: string) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(page) || page < 1 || page > 100000
    || !validDate(from) || !validDate(to) || from && to && from > to) {
    return NextResponse.json({ error: '分页或日期范围无效' }, { status: 400 })
  }

  const admin = createSupabaseAdmin()
  // 翻页必须有固定顺序，否则相邻两页可能重复或漏行；函数本身不排序，这里按内容编号排。
  const { rows: overview, error: overviewError } = await fetchAll((start, end) => admin.rpc(
    'content_workflow_overview', { p_tenant_id: user.tenantId },
  ).order('content_id').range(start, end))
  if (overviewError) return NextResponse.json({ error: overviewError.message }, { status: 500 })
  const { rows: archived, error: archiveError } = await fetchAll((start, end) => admin.from('content_item').select('id')
    .eq('tenant_id', user.tenantId).not('workspace_archived_at', 'is', null).order('id').range(start, end))
  if (archiveError) return NextResponse.json({ error: '读取归档状态失败' }, { status: 500 })
  const archivedIds = new Set(archived.map((row) => row.id as string))
  const summaries = overview.map((row) => {
    if (archivedIds.has(row.content_id as string)) return { ...row, workflow_status: 'archived' }
    // 成品母稿和测试稿没有任务，不能与已经安排账号的待发任务混为一类。
    return row.workflow_status === 'ready' && Number(row.task_total ?? 0) === 0
      ? { ...row, workflow_status: 'prepared' } : row
  })
  const counts = summaries.reduce<Record<string, number>>((all, row) => {
    const key = String(row.workflow_status ?? 'draft')
    all[key] = (all[key] ?? 0) + 1
    return all
  }, {})
  const matchingIds = workflow
    ? summaries.filter((row) => row.workflow_status === workflow).map((row) => row.content_id as string)
    : summaries.filter((row) => row.workflow_status !== 'archived').map((row) => row.content_id as string)

  const columns = 'id, title, topic_type, status, workspace_archived_at, gen_mode, generation_status, material_ids, gen_material_ids, updated_at, created_at, template_id, account_ids, template:template_id(id, name)'
  // 关键词和日期条件在下面几种查法里都要一致，集中在一处加。
  type Filterable<T> = { ilike(column: string, pattern: string): T; gte(column: string, value: string): T; lt(column: string, value: string): T }
  const narrowed = <T extends Filterable<T>>(query: T): T => {
    let next = query
    if (search) next = next.ilike('title', `%${search.replace(/[\\%_]/g, '\\$&')}%`)
    if (from) next = next.gte('created_at', localIso(from))
    if (to) next = next.lt('created_at', startOfLocalDay(shiftDay(to, 1)).toISOString())
    return next
  }
  // 状态回写会更新旧内容；按创建时间稳定排序，不能让后台核对把历史内容顶到今天。
  const listing = () => narrowed(admin.from('content_item').select(columns, { count: 'exact' })
    .eq('tenant_id', user.tenantId))
    .order('created_at', { ascending: false }).order('id', { ascending: false })

  let data: Array<Record<string, unknown>> | null = null
  let count: number | null = 0
  let error: { message: string } | null = null
  if (matchingIds.length <= ID_BATCH) {
    const q = listing().range((page - 1) * limit, page * limit - 1)
    ;({ data, error, count } = await (matchingIds.length ? q.in('id', matchingIds) : q.eq('id', '00000000-0000-0000-0000-000000000000')))
  } else if (!workflow) {
    // 没选状态时 matchingIds 就是「本工作区全部未归档内容」。总览把两种情况算作归档：
    // 工作区归档时间不为空，或内容状态本身是 archived（见 content_workflow_overview）。
    // 直接用这两个条件筛，和按 id 名单筛是同一批内容，但不用把上千个 id 拼进地址。
    ;({ data, error, count } = await listing().is('workspace_archived_at', null).neq('status', 'archived')
      .range((page - 1) * limit, page * limit - 1))
  } else {
    // 选了状态且名单很长：状态是总览算出来的，数据库里没有对应的列可筛，只能按 id 查。
    // 分批只取排序要用的两列，在内存里排好、切出当前页，再回头取这一页的完整数据。
    const order: Array<{ id: string; created_at: string }> = []
    const batches: string[][] = []
    for (let i = 0; i < matchingIds.length; i += ID_BATCH) batches.push(matchingIds.slice(i, i + ID_BATCH))
    // 一次并发四批：两万条也只有六十多批，不会把数据库连接占满。
    for (let i = 0; i < batches.length && !error; i += 4) {
      const results = await Promise.all(batches.slice(i, i + 4).map((ids) => narrowed(
        admin.from('content_item').select('id, created_at').eq('tenant_id', user.tenantId)).in('id', ids)))
      for (const result of results) {
        if (result.error) { error = result.error; break }
        order.push(...((result.data ?? []) as Array<{ id: string; created_at: string }>))
      }
    }
    if (!error) {
      // 和数据库排序一致：创建时间新的在前，同一时刻按编号倒序。
      order.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
        || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)
        || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      count = order.length
      const pageIds = order.slice((page - 1) * limit, page * limit).map((row) => row.id)
      if (pageIds.length) ({ data, error } = await listing().in('id', pageIds))
      else data = []
    }
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 列表缩略图取每条内容的封面（第一版渲染的第一张）
  const ids = (data ?? []).map((c) => c.id as string)
  const covers: Record<string, string> = {}
  const storyCounts = new Map<string, { total: number; done: number }>()
  const taskRows: Array<Record<string, unknown>> = []
  const accountNames = new Map<string, string>()
  const accountPlatforms = new Map<string, string>()
  if (ids.length) {
    const [{ data: rs }, { data: ps }, { data: tasks, error: tasksError }] = await Promise.all([
      publicationOnly ? Promise.resolve({ data: [] as Record<string, unknown>[] })
        : admin.from('content_render').select('content_id, cover_key')
          .eq('tenant_id', user.tenantId).in('content_id', ids).eq('status', 'done').not('cover_key', 'is', null),
      admin.from('content_page').select('content_id, image_key, page_no, status')
        .eq('tenant_id', user.tenantId).in('content_id', ids),
      admin.from('publish_task')
        .select('id, content_id, account_id, status, created_at, submitted_at, published_at, scheduled_at, published_url, postiz_post_id, postiz_status, postiz_synced_at, postiz_checked_at, postiz_sync_error, error, manual_confirmed_at, manual_confirmed_username, manual_published_url, closed_at, closed_reason, closed_username')
        .eq('tenant_id', user.tenantId).in('content_id', ids),
    ])
    if (tasksError) return NextResponse.json({ error: '发布结果读取失败，请重试' }, { status: 503 })
    try {
      const [snapshot,native]=await Promise.all([readPublicationSnapshot(user.tenantId),readNativePublicationSnapshot(user.tenantId)])
      // 只合并这批内容已有任务的确切编号或链接，不凭标题关联独立发布记录。
      taskRows.push(...withNativePublications(mergePublicationRecords((tasks ?? []) as PublicationRecord[], snapshot.posts, false),native,false))
    } catch { return NextResponse.json({ error: '发布记录读取失败，请重试' }, { status: 503 }) }
    const accountIds = [...new Set([
      ...taskRows.map((task) => task.account_id as string),
      ...(data ?? []).flatMap((content) => (content.account_ids ?? []) as string[]),
    ].filter(Boolean))]
    if (accountIds.length) {
      const { data: accounts } = await admin.from('social_account').select('id, name, spec_id')
        .eq('tenant_id', user.tenantId).in('id', accountIds)
      // 平台规格为共享字典，没有 tenant_id；账号关联仍先经过租户筛选。
      const { data: specs } = await admin.from('platform_spec').select('id, platform')
      const platforms = new Map((specs || []).map(s => [s.id, s.platform]))
      for (const account of accounts ?? []) {
        accountNames.set(account.id as string, account.name as string)
        accountPlatforms.set(account.id as string, String(platforms.get(account.spec_id) || ''))
      }
    }
    for (const p of ps ?? []) {
      const cid = p.content_id as string
      const current = storyCounts.get(cid) ?? { total: 0, done: 0 }
      current.total++
      if (p.status === 'done') current.done++
      storyCounts.set(cid, current)
    }
    const keys = [...new Set([
      ...(rs ?? []).map((r) => r.cover_key as string),
      ...(ps ?? []).filter((p) => p.status === 'done' && p.page_no === 1)
        .map((p) => p.image_key as string),
    ].filter(Boolean))]
    if (!publicationOnly && keys.length) {
      try {
        const urls = await presignMany(await loadR2Config(user.tenantId), keys)
        for (const r of rs ?? []) {
          const cid = r.content_id as string
          if (!covers[cid]) covers[cid] = urls[r.cover_key as string]
        }
        for (const p of (ps ?? []).filter((x) => x.status === 'done' && x.page_no === 1)) {
          const cid = p.content_id as string
          if (!covers[cid]) covers[cid] = urls[p.image_key as string]
        }
      } catch {
        // R2 未配置时列表照常返回，只是没有缩略图
      }
    }
  }

  const overviewById = new Map(summaries.map((row) => [row.content_id as string, row]))
  return NextResponse.json({
    items: (data ?? []).map((c) => {
      const story = storyCounts.get(c.id as string) ?? { total: 0, done: 0 }
      const summary = overviewById.get(c.id as string) ?? { workflow_status: 'draft' }
      const contentTasks = taskRows.filter((task) => task.content_id === c.id)
      const taskByAccount = new Map(contentTasks.map((task) => [task.account_id as string, task]))
      const targetAccountIds = [...new Set([
        ...((c.account_ids ?? []) as string[]), ...contentTasks.map((task) => task.account_id as string),
      ])]
      const accountStates = targetAccountIds.map((accountId) => {
        const task = taskByAccount.get(accountId)
        return {
          ...task,
          account_id: accountId,
          account_name: accountNames.get(accountId) ?? '账号已删除',
          platform: accountPlatforms.get(accountId) || '',
          status: task?.status ?? 'not_created',
          scheduled_at: task?.scheduled_at ?? null,
          published_url: task?.published_url ?? null,
        }
      })
      return { ...c, cover: covers[c.id as string] ?? null,
        story_page_count: story.total, story_done_count: story.done,
        workflow_status: summary.workflow_status,
        publish_summary: {
          total: Number(summary.task_total ?? 0),
          published: Number(summary.task_published ?? 0),
          scheduled: Number(summary.task_scheduled ?? 0),
          open: Number(summary.task_open ?? 0),
          failed: Number(summary.task_failed ?? 0),
          skipped: Number(summary.task_skipped ?? 0),
          next_scheduled_at: summary.next_scheduled_at ?? null,
          accounts: accountStates,
        },
      }
    }),
    total: count ?? 0,
    page, pageSize: limit, pageCount: Math.max(1, Math.ceil((count ?? 0) / limit)),
    allTotal: summaries.length - (counts.archived ?? 0),
    counts,
  })
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const body = (await req.json()) as {
    template_id?: string; title?: string; style_id?: string; gen_mode?: string; topic_id?: string
  }
  // AI 生图那条线没有版式母题 —— 它不填字段、不套模板
  const genMode = body.gen_mode === 'video' ? 'video' : body.gen_mode === 'aigc' ? 'aigc' : 'template'
  if (genMode === 'template' && !body.template_id) {
    return NextResponse.json({ error: '缺少版式' }, { status: 400 })
  }

  const admin = createSupabaseAdmin()
  const { data: topic } = body.topic_id
    ? await admin.from('topic').select('id, title, note, account_ids, content_id')
        .eq('tenant_id', user.tenantId).eq('id', body.topic_id).maybeSingle()
    : { data: null }
  if (body.topic_id && !topic) return NextResponse.json({ error: '选题不存在' }, { status: 404 })
  if (topic?.content_id) {
    return NextResponse.json({ error: '这个选题已经建立过内容', id: topic.content_id }, { status: 409 })
  }
  let videoDefaults = null
  if (genMode === 'video') {
    try { videoDefaults = await posterPreferences(user.tenantId, user.id) }
    catch { return NextResponse.json({ error: '读取常用设置失败，请重试' }, { status: 503 }) }
  }
  let tpl: { id: string; topic_type: string } | null = null
  if (body.template_id) {
    const { data } = await admin
      .from('layout_template').select('id, topic_type')
      .eq('id', body.template_id).or(`tenant_id.is.null,tenant_id.eq.${user.tenantId}`).maybeSingle()
    if (!data) return NextResponse.json({ error: '版式不存在' }, { status: 400 })
    tpl = data as { id: string; topic_type: string }
  }

  const { data, error } = await admin
    .from('content_item')
    .insert({
      tenant_id: user.tenantId,
      template_id: tpl?.id ?? null,
      // AIGC 没有版式母题。这里曾经默认成 'brand'，导致写正文时
      // 走了「公司品牌宣传帖」的铁律（只用公司资料里的事实），
      // 运营给的主题被整个丢掉、退回去写公司自述（实测踩到）
      topic_type: tpl?.topic_type ?? genMode,
      gen_mode: genMode,
      title: topic?.title || body.title?.trim() || '未命名内容',
      brief: topic ? [topic.title, topic.note].filter(Boolean).join('。') : '',
      account_ids: topic?.account_ids ?? [],
      style_id: body.style_id || null,
      created_by: user.id,
    })
    .select('id').single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (genMode === 'video') {
    const { error: videoError } = await admin.from('video_project').insert({
      tenant_id: user.tenantId, content_id: data.id, title: topic?.title || body.title?.trim() || '未命名海报视频',
      brief: topic ? [topic.title, topic.note].filter(Boolean).join('\n\n') : body.title?.trim() || '',
      poster_options: { ...(videoDefaults ?? {}), layout_mode: 'auto' },
      duration_seconds: 30, output_format: 'vertical', created_by: user.id,
    })
    if (videoError) {
      await admin.from('content_item').delete().eq('tenant_id', user.tenantId).eq('id', data.id)
      return NextResponse.json({ error: '建立海报视频失败，请稍后重试' }, { status: 500 })
    }
  }
  if (topic) {
    const { data: linked, error: linkError } = await admin.from('topic').update({
      status: 'used', content_id: data.id,
      used_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq('tenant_id', user.tenantId).eq('id', topic.id).is('content_id', null)
      .select('id').maybeSingle()
    if (linkError || !linked) {
      // 两个窗口同时确认时，只保留先成功关联的一条，避免同一选题产生重复草稿。
      await admin.from('content_item').delete().eq('tenant_id', user.tenantId).eq('id', data.id)
      return NextResponse.json({ error: '这个选题刚刚已经建立过内容，请返回选题池打开' }, { status: 409 })
    }
  }
  return NextResponse.json({ id: data.id })
}
