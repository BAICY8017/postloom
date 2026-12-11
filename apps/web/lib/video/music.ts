import { createSupabaseAdmin } from '../supabase/server'
import { randomInt } from 'node:crypto'

// 只从当前租户可用的音频里抽取；用总数与偏移避免素材库超过默认分页后漏选。
export async function randomLibraryMusic(tenantId: string, excludeId?: string | null) {
  const admin = createSupabaseAdmin()
  const candidates = (head = false) => {
    let query = admin.from('asset_material').select('id', { count: 'exact', head })
      .eq('tenant_id', tenantId).eq('kind', 'audio').eq('usable', true)
    if (excludeId) query = query.neq('id', excludeId)
    return query
  }
  const { count, error } = await candidates(true)
  if (error || count === null) throw new Error('读取音乐库失败，请稍后重试')
  if (!count) return null
  const offset = randomInt(count)
  const { data, error: pickError } = await candidates().order('id').range(offset, offset).maybeSingle()
  if (pickError || !data) throw new Error('音乐库已更新，请重试')
  return selectedMusic(tenantId, data.id)
}

// 新增曲目于 2026-10-20 核对作者官网 CC BY 4.0；发布时必须保留署名。
export const CURATED_MUSIC = [
  { id: 'carefree', title: '轻快日常 · Carefree', filename: 'Carefree.mp3', isrc: 'USUAN1400037', note: '尤克里里与轻打击乐，适合街景、外景与轻松节奏' },
  { id: 'clean-soul', title: '安静漫游 · Clean Soul', filename: 'Clean Soul.mp3', isrc: 'USUAN1300033', note: '电钢琴与贝斯，适合慢节奏、风景与安静的海报' },
  { id: 'life-of-riley', title: '明亮出游 · Life of Riley', filename: 'Life of Riley.mp3', isrc: 'USUAN1400054', note: '尤克里里、吉他与轻打击乐，适合城市和海边画面' },
  { id: 'easy-lemon', title: '轻松午后 · Easy Lemon', filename: 'Easy Lemon.mp3', isrc: 'USUAN1200076', note: '吉他与马林巴，适合酒店、街景与悠闲午后' },
  { id: 'dream-culture', title: '悠然山水 · Dream Culture', filename: 'Dream Culture.mp3', isrc: 'USUAN1300046', note: '钢琴与舒缓打击乐，适合雪景、山景与慢节奏' },
  { id: 'almost-bliss', title: '宁静假日 · Almost Bliss', filename: 'Almost Bliss.mp3', isrc: 'USUAN1900015', note: '吉他与打击乐，适合自然景色与度假留白' },
]
export function musicCredit(track: typeof CURATED_MUSIC[number]) {
  return `"${track.filename.replace('.mp3', '')}" — Kevin MacLeod. https://incompetech.com/music/royalty-free/index.html?isrc=${track.isrc} · CC BY 4.0: https://creativecommons.org/licenses/by/4.0/ · Edited.`
}
export function withMusicCredit(caption: string, credit: string) {
  const clean = caption.split('\n\n[Music credit]')[0].trim()
  return credit ? `${clean.slice(0, Math.max(0, 2180 - credit.length))}\n\n[Music credit]\n${credit}` : clean
}
export async function selectedMusic(tenantId: string, assetId?: string | null) {
  if (!assetId) return null
  const { data, error } = await createSupabaseAdmin().from('asset_material').select('id,title,storage_key,license_note,gen_meta,file_hash')
    .eq('tenant_id', tenantId).eq('id', assetId).eq('kind', 'audio').eq('usable', true).maybeSingle()
  if (error || !data) throw new Error('背景音乐不可用，请重新选择')
  const curated = CURATED_MUSIC.find(t => data.file_hash === `incompetech-${t.isrc}`)
  return { ...data, credit: curated ? musicCredit(curated) : typeof data.gen_meta?.music_credit === 'string' ? data.gen_meta.music_credit as string : '' }
}
