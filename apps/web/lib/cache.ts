// ============================================================
// 进程内小缓存
//
// 数据库和应用不在同一机房时，一次查询要几十毫秒（首次握手更久）。
// 一个页面串行查四五次就是半秒，用户的感受就是「点哪儿都要等一下」。
//
// 但真正每次都变的只有内容、素材、任务这些业务表。平台规格、语言、
// 品牌配置、文案资料这几张几乎不动，却每个请求都要查一遍 ——
// 缓存掉它们，每个请求能少两三次跨区往返。
//
// 只做进程内缓存，不引 Redis：单实例部署，重启即清空，
// 写操作显式失效。数据新鲜度换来的是每次点击少等 200–400ms。
// ============================================================

interface Entry<T> { at: number; value: T }

const store = new Map<string, Entry<unknown>>()
const inflight = new Map<string, Promise<unknown>>()

/** 默认 5 分钟。配置类数据改完会显式失效，不靠过期兜底 */
const DEFAULT_TTL = 5 * 60_000

/**
 * 取缓存，没有就用 loader 取并存下。
 *
 * 并发请求会合流到同一个 loader —— 否则冷启动时十几个请求
 * 同时打过去，缓存反而没起作用。
 */
export async function cached<T>(
  key: string, loader: () => Promise<T>, ttl = DEFAULT_TTL,
): Promise<T> {
  const hit = store.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.value as T

  const running = inflight.get(key)
  if (running) return running as Promise<T>

  const p = loader()
    .then((value) => {
      store.set(key, { at: Date.now(), value })
      return value
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** 按前缀失效。改了配置就把相关前缀清掉，别等 TTL */
export function invalidate(prefix: string): void {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k)
}

/** 清空。只在测试和进程级重置时用 */
export function invalidateAll(): void {
  store.clear()
}
