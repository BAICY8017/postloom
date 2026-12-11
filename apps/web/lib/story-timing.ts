export interface StoryEstimate { typical: number; upper: number }
export interface StoryTiming { generate?: StoryEstimate; compose?: StoryEstimate }

// 使用完成任务的实际耗时，不把网关不可预测的等待冒充精确倒计时。
export function storyTiming(rows: { started_at?: string | null; finished_at?: string | null; layout_analysis?: { imageApiCalled?: boolean; composeOnly?: boolean } | null }[]): StoryTiming {
  const result: StoryTiming = {}
  for (const mode of ['generate', 'compose'] as const) {
    const samples = rows.filter(r => (r.layout_analysis?.imageApiCalled ? 'generate' : 'compose') === mode)
      .map(r => (Date.parse(r.finished_at ?? '') - Date.parse(r.started_at ?? '')) / 1000)
      .filter(n => Number.isFinite(n) && n > 0 && n < 1800).sort((a, b) => a - b)
    if (samples.length >= 3) result[mode] = { typical: Math.ceil(samples[Math.floor(samples.length / 2)]), upper: Math.ceil(samples[Math.floor((samples.length - 1) * .9)]) }
  }
  return result
}

export function remainingTime(estimate: StoryEstimate | undefined, elapsed: number) {
  if (!estimate) return '尚无足够耗时记录，请以实际进度为准'
  if (elapsed >= estimate.upper) return '已超过常见耗时，后台仍在处理；请勿重复提交'
  return `预计还需约 ${Math.max(1, estimate.typical - elapsed)}–${Math.max(1, estimate.upper - elapsed)} 秒（仅供参考）`
}
