import { createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignMany } from '@/lib/r2'
import { cleanStoryEditor, storyBaseId } from '@/lib/story-editor'
import { storyTiming } from '@/lib/story-timing'
import { storyPageUrls } from '@/lib/story-page-urls'
import { cached } from '@/lib/cache'

/** 调用方先验证母内容归属；不缓存编辑稿，只复用只读耗时样本和图片签名。 */
export async function readStoryWorkspace(tenantId: string, contentId: string) {
  const admin=createSupabaseAdmin()
  const [pageResult,timing]=await Promise.all([
    admin.from('content_page').select('*').eq('tenant_id',tenantId).eq('content_id',contentId).order('page_no'),
    cached(`story-timing:${tenantId}`,async()=>{
      const {data,error}=await createSupabaseAdmin().from('content_page').select('started_at, finished_at, layout_analysis')
        .eq('tenant_id',tenantId).eq('status','done').order('finished_at',{ascending:false}).limit(40)
      if(error) throw new Error('耗时样本读取失败')
      return storyTiming(data||[])
    },60_000).catch(()=>({})),
  ])
  if(pageResult.error) throw new Error('页面读取失败')
  const pages=pageResult.data||[]
  const ids=[...new Set(pages.flatMap(p=>[p.background_material_id||p.reference_material_id,p.generated_material_id,...(cleanStoryEditor(p.brand_layout?.editor).referenceIds||[])]).filter(Boolean))]
  const {data:mats,error:materialError}=ids.length ? await admin.from('asset_material').select('id, title, storage_key').eq('tenant_id',tenantId).in('id',ids):{data:[],error:null}
  if(materialError) throw new Error('页面素材读取失败')
  const keys=[...(mats||[]).map(m=>m.storage_key as string),...pages.map(p=>p.image_key as string).filter(Boolean)]
  let urls:Record<string,string>={}
  if(keys.length) try { urls=await storyPageUrls(tenantId,keys,async missing=>presignMany(await loadR2Config(tenantId),missing)) } catch { /* 签名失败只显示占位，不把旧草稿覆盖为成功。 */ }
  const backgrounds=new Map((mats||[]).map(m=>[m.id as string,{id:m.id,title:m.title,url:urls[m.storage_key as string]||null}]))
  return {timing,pages:pages.map(p=>({...p,background:backgrounds.get((p.background_material_id||p.reference_material_id) as string)||null,
    reference:backgrounds.get((p.background_material_id||p.reference_material_id) as string)||null,
    image_url:p.image_key?urls[p.image_key as string]||null:null,base_image:backgrounds.get(storyBaseId(p) as string)||null,
    page_references:(cleanStoryEditor(p.brand_layout?.editor).referenceIds||[]).map(id=>backgrounds.get(id)).filter(Boolean)}))}
}
