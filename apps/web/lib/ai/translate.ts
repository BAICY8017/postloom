// ============================================================
// 转译
//
// 不是翻译。直译出来的东西在目标市场是废的：
//  · 同一种语言的不同地区用词不同（简中「攻略」到繁中常说「懶人包」），
//    价格敏感度和在地感的权重也不一样
//  · 在原市场成立的卖点，换一个市场可能根本不成立，得换成当地读者
//    认可的说法，而不是硬翻
//  · 读者的认知起点不同：原文默认大家都知道的专有名词，
//    到另一个市场可能要补一句说明
// （通用版不再举某个行业的例子；具体市场差异由各语言的 market 说明提供。）
//
// 所以每种语言在 app_language.market 里写了自己的市场说明，
// 连同原文一起喂给模型，要求它按目标市场重写而不是逐句翻。
//
// 版面结构必须保持一致 —— 页序、字段数、行数都是渲染器依赖的，
// 译文只换文字不换骨架。
// ============================================================
import { complete, parseJson } from './gateway'
import { createSupabaseAdmin } from '../supabase/server'
import { assertLocalizedFields } from './output-language'

function sameShape(source: unknown, target: unknown): boolean {
  if (Array.isArray(source)) return Array.isArray(target) && source.length === target.length
    && source.every((v, i) => sameShape(v, target[i]))
  if (source && typeof source === 'object') {
    if (!target || typeof target !== 'object' || Array.isArray(target)) return false
    const a = Object.keys(source), b = Object.keys(target)
    return a.length === b.length && a.every((k) => k in target && sameShape(
      (source as Record<string, unknown>)[k], (target as Record<string, unknown>)[k]))
  }
  return typeof source === typeof target
}

interface FieldDef {
  key: string
  label: string
  type: 'text' | 'textarea' | 'lines' | 'group' | 'list'
  fields?: FieldDef[]
  max?: number
}

/** 只翻文字，结构照抄 —— 用原文的形状生成 schema，保证译文能直接塞回渲染器 */
function schemaOf(v: unknown): unknown {
  if (typeof v === 'string') return { type: 'string' }
  if (typeof v === 'number') return { type: 'number' }
  if (typeof v === 'boolean') return { type: 'boolean' }
  if (v === null) return { type: 'null' }
  if (Array.isArray(v)) {
    return { type: 'array', items: v.length ? schemaOf(v[0]) : { type: 'string' } }
  }
  if (v && typeof v === 'object') {
    const props: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) props[k] = schemaOf(x)
    return { type: 'object', properties: props, required: Object.keys(props) }
  }
  return { type: 'string' }
}

/** 字段字数上限：不同语言同一段话长度差很多，得按目标语言重新提示 */
function limits(fields: FieldDef[], prefix = ''): string[] {
  const out: string[] = []
  for (const f of fields) {
    const p = prefix ? `${prefix}.${f.key}` : f.key
    if (f.max && ['text', 'textarea'].includes(f.type)) out.push(`${p} 约 ${f.max} 字以内`)
    if (f.max && ['lines', 'list'].includes(f.type)) out.push(`${p} 最多 ${f.max} 项`)
    if (f.fields?.length) out.push(...limits(f.fields, p))
  }
  return out
}

export async function translateFields(
  tenantId: string, contentId: string, target: string, userId?: string | null,
): Promise<Record<string, unknown>> {
  const admin = createSupabaseAdmin()

  const { data: item } = await admin.from('content_item')
    .select('fields, template_id, source_language, translations')
    .eq('id', contentId).eq('tenant_id', tenantId).maybeSingle()
  if (!item) throw new Error('内容不存在')
  if (target === item.source_language) throw new Error('目标语言和原文一样')

  const src = (item.fields ?? {}) as Record<string, unknown>
  if (!Object.keys(src).length) throw new Error('原文还是空的，先写文案')

  const [{ data: lang }, { data: from }, { data: tpl }] = await Promise.all([
    admin.from('app_language').select('code, label, market').eq('code', target).maybeSingle(),
    admin.from('app_language').select('label').eq('code', item.source_language).maybeSingle(),
    // 版式只认公共的或本工作区自建的：内容上的 template_id 万一指向别的工作区，也不能把对方的版式读出来。
    admin.from('layout_template').select('field_schema').eq('id', item.template_id)
      .or(`tenant_id.is.null,tenant_id.eq.${tenantId}`).maybeSingle(),
  ])
  if (!lang) throw new Error(`未知语言 ${target}`)

  const caps = limits((tpl?.field_schema ?? []) as FieldDef[])

  const raw = await complete({
    tenantId, userId, purpose: 'translate', scope: 'translate',
    maxTokens: 8000, temperature: 0.6,
    system: `你要把一套社媒图文的版面文字从${from?.label ?? '原文'}转成${lang.label}。

【这不是翻译，是按目标市场重写】
${lang.market || '按目标语言读者的阅读与用词习惯表达。'}

必须做到：
· 保持完全相同的 JSON 结构 —— 字段名、数组长度、嵌套层级一个都不能变。
  这些是版面渲染依赖的骨架，多一项少一项都会出空白页
· 标题类字段是要排进版面的大字，按目标语言的习惯重写得短而有力，
  不要为了忠实原文而写成长句
· 数字、专有名词（品牌、产品、地名）、价格一律照搬，不许改动也不许自行补充
· 原文里的营销话术如果在目标市场不成立，换成成立的说法，
  而不是硬翻 —— 这一条比忠实原文重要

${caps.length ? `字数与项数限制（超了会在图上溢出）：\n${caps.map((c) => `· ${c}`).join('\n')}` : ''}

只输出 JSON。`,
    content: [{ type: 'text', text: JSON.stringify(src, null, 1).slice(0, 12000) }],
    jsonSchema: schemaOf(src) as Record<string, unknown>,
  })

  const out = parseJson<Record<string, unknown>>(raw)
  if (!sameShape(src, out)) throw new Error('译文结构不完整，请重试，未保存此稿')
  assertLocalizedFields(out, target)

  // 合并写回，不动其他语言
  const merged = { ...((item.translations ?? {}) as Record<string, unknown>), [target]: out }
  const { error } = await admin.from('content_item')
    .update({ translations: merged, updated_at: new Date().toISOString() })
    .eq('id', contentId).eq('tenant_id', tenantId)
  if (error) throw new Error('译文保存失败，请重试')

  return out
}

/** 缺译文必须阻断，原文不能冒充目标语言。 */
export function fieldsFor(
  item: { fields: unknown; translations: unknown; source_language: string },
  lang: string,
): Record<string, unknown> {
  if (lang === item.source_language) {
    assertLocalizedFields(item.fields, lang)
    return (item.fields ?? {}) as Record<string, unknown>
  }
  const t = (item.translations ?? {}) as Record<string, Record<string, unknown>>
  if (!t[lang] || !Object.keys(t[lang]).length) throw new Error('缺少目标语言译文，请先完成转译')
  assertLocalizedFields(t[lang], lang)
  return t[lang]
}
