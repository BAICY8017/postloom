// 只提供表达方法，不提供可反复套用的成品句子；事实与语言规则仍优先。
// 开源通用版：方向里不预设行业（原先写死「目的地」「旅行杂志」「游客」），题材由原文决定。
export const COPY_VOICES = [
  { id: 'auto', name: '按内容判断', note: '由原文的场景与信息密度决定表达', direction: '根据本篇原文选择合适的叙事方式，不默认文艺、攻略或服务推销。' },
  { id: 'journal', name: '街巷小誌', note: '具体物象、短图说、沿途观察', direction: '像街巷小誌，以原文独有的物象与动作串联短图说；语句轻巧，观察具体，不虚构见闻。' },
  { id: 'culture', name: '人文观察', note: '从人、手艺与日常细节展开', direction: '用人文观察的方式，从原文已证实的人、手艺、空间或日常细节理解本篇主题；温和有层次，不虚构历史与文化典故。' },
  { id: 'warm', name: '温暖叙事', note: '从真实动作与关系传递温度', direction: '用真实动作、细节与原文已知的人物关系推进叙事；亲切而克制，不代客户或读者虚构感受，不默认亲子或情侣情节。' },
  { id: 'editorial', name: '杂志专题', note: '鲜明主题、精练标题、段落有节奏', direction: '像杂志专题，以鲜明主题和精练标题组织内容，段落有长短节奏；美感来自准确观察，不靠空泛形容词。' },
  { id: 'guide', name: '清晰攻略', note: '重点明确，保留必要条件与限制', direction: '按读者真实决策组织信息，突出原文的重点、条件与限制；不补造路线、价格、时间，不把每页都写成提醒。' },
] as const
export type CopyVoice = typeof COPY_VOICES[number]['id']
export function normalizeCopyVoice(value: unknown): CopyVoice {
  return COPY_VOICES.find(v => v.id === value)?.id ?? 'auto'
}
export function copyVoiceDirection(value: unknown): string {
  const voice = COPY_VOICES.find(v => v.id === normalizeCopyVoice(value))!
  return `【本篇表达方向：${voice.name}】${voice.direction} 只改变表达，不改变原文事实，不把风格名称直接写进成品。`
}
