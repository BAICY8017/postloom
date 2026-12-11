// 详情接口确实需要两层 videos，不能与搜索接口用同一段相对路径。
export function stockVideoUrl(videoId: number): string {
  if (!Number.isSafeInteger(videoId) || videoId <= 0) throw new Error('素材编号无效')
  return `https://api.pexels.com/v1/videos/videos/${videoId}`
}

export async function fetchStockJson(url: string, key: string, stage: '搜索' | '读取视频详情') {
  let response: Response
  try {
    response = await fetch(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new Error(`${stage}连接超时或网络异常，请稍后重试`)
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('素材服务授权失败，请检查系统配置中的 Pexels 连接')
    if (response.status === 429) throw new Error('素材服务请求额度暂时用尽，请稍后重试')
    if (response.status === 404) throw new Error(`${stage}失败：素材不存在或接口地址不可用，请重新搜索`)
    throw new Error(`${stage}失败：素材服务暂不可用（${response.status}），请稍后重试`)
  }
  try { return await response.json() }
  catch { throw new Error(`${stage}失败：素材服务返回了无效数据，请稍后重试`) }
}
