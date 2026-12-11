import { cleanRegion } from '@/lib/materials/region'
import { isGeneratedMaterial } from '@/lib/materials/real-photo'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { loadR2Config, deleteObject } from '@/lib/r2'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * 素材批量操作。
 *
 * set    批量改区域/季节/可用性。改了区域季节顺手锁上 ——
 *        人批量确认过的值，不该被下一次重新打标覆盖
 * retag  重新打标：置回 pending，服务器清扫队列自己消化
 * delete 批量删除：被内容引用过的跳过并报出来，不悄悄删
 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { ids, action, patch } = (await req.json()) as {
    ids?: string[]
    action?: 'set' | 'retag' | 'delete' | 'confirm_licensed_history'
    patch?: { region?: string | null; season?: string | null; usable?: boolean; source?: string }
  }
  const admin = createSupabaseAdmin()
  const tid = user.tenantId
  if(action==='confirm_licensed_history'){
    // 负责人明确确认历史非AI图片的使用授权；保留细分来源和原可用性，不推断所有权。
    let updated=0,skipped=0,failed=0
    const rows:Record<string,unknown>[]=[]
    for(let offset=0;;offset+=500){
      const part=await admin.from('asset_material').select('id,source,gen_meta,license_note').eq('tenant_id',tid).eq('kind','image').in('source',['unknown','external']).order('id').range(offset,offset+499)
      if(part.error)return NextResponse.json({error:'读取历史素材失败'},{status:500})
      rows.push(...(part.data||[]));if((part.data||[]).length<500)break
    }
    let cursor=0
    await Promise.all(Array.from({length:Math.min(4,rows.length)},async()=>{
      for(;;){const row=rows[cursor++];if(!row)return
        if(isGeneratedMaterial(row)){skipped++;continue}
        const note=[row.license_note,`${new Date().toISOString().slice(0,10)} 负责人确认：历史非AI图片为已授权素材；未据此认定自有拍摄。`].filter(Boolean).join('\n')
        const result=await admin.from('asset_material').update({source:'licensed',license_note:note},{count:'exact'}).eq('tenant_id',tid).eq('id',row.id).eq('source',row.source)
        if(result.error){failed++;continue}
        if(!result.count){skipped++;continue}updated++
        await writeAudit({tenantId:tid,userId:user.id,action:'confirm_material_license',entityType:'asset_material',entityId:String(row.id),after:{previous_source:row.source,previous_license_note:row.license_note,source:'licensed',basis:'负责人确认历史非AI素材已获授权'}})
      }
    }))
    return NextResponse.json({ok:failed===0,updated,skipped,failed})
  }
  if (!Array.isArray(ids) || !ids.length) return NextResponse.json({ error: '没有选中素材' }, { status: 400 })
  if (ids.length > 500) return NextResponse.json({ error: '一次最多 500 张' }, { status: 400 })

  if (action === 'retag') {
    const { error, count } = await admin.from('asset_material')
      .update({ ai_status: 'pending', ai_error: null }, { count: 'exact' })
      .eq('tenant_id', tid).in('id', ids)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, queued: count ?? 0 })
  }

  if (action === 'delete') {
    const { data: rows } = await admin.from('asset_material')
      .select('id, storage_key, used_count')
      .eq('tenant_id', tid).in('id', ids)
    const inUse = (rows ?? []).filter((r) => (r.used_count ?? 0) > 0)
    const removable = (rows ?? []).filter((r) => (r.used_count ?? 0) === 0)

    if (removable.length) {
      try {
        const cfg = await loadR2Config(tid)
        await Promise.all(removable.map((r) =>
          deleteObject(cfg, r.storage_key as string).catch(() => {})))
      } catch { /* R2 不可用不阻塞记录清理 */ }
      const { error } = await admin.from('asset_material')
        .delete().eq('tenant_id', tid).in('id', removable.map((r) => r.id as string))
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ ok: true, deleted: removable.length, skippedInUse: inUse.length })
  }

  if (action === 'set') {
    const p: Record<string, unknown> = {}
    const lock: string[] = []
    // 地区是手填的自由文本：去掉首尾空白、过长的当没填，免得同一个地方存出两种写法
    if (patch && 'region' in patch) { p.region = cleanRegion(patch.region); lock.push('region') }
    if (patch && 'season' in patch) { p.season = patch.season || null; lock.push('season') }
    if (patch && 'source' in patch) {
      if(!['own','licensed','supplier','customer','stock','external','unknown','generated'].includes(patch.source||''))return NextResponse.json({error:'素材来源不正确'},{status:400})
      p.source=patch.source
    }
    if (patch && 'usable' in patch) p.usable = Boolean(patch.usable)
    if (!Object.keys(p).length) return NextResponse.json({ error: '没有要改的字段' }, { status: 400 })

    // human_locked 要按行合并，不能整列覆盖 —— 分批并发逐行更新
    const { data: rows } = await admin.from('asset_material')
      .select('id, human_locked, source, gen_meta').eq('tenant_id', tid).in('id', ids)
    let done = 0
    const list = rows ?? []
    let cursor = 0
    await Promise.all(Array.from({ length: Math.min(8, list.length) }, async () => {
      for (;;) {
        const i = cursor++
        if (i >= list.length) return
        const row = list[i]
        if(p.source && p.source!=='generated' && (isGeneratedMaterial(row)))continue
        const merged = [...new Set([...(row.human_locked as string[] ?? []), ...lock])]
        const { error } = await admin.from('asset_material')
          .update({ ...p, human_locked: merged })
          .eq('id', row.id).eq('tenant_id', tid)
        if (!error) done++
      }
    }))
    return NextResponse.json({ ok: true, updated: done })
  }

  return NextResponse.json({ error: '未知操作' }, { status: 400 })
}
