// ============================================================
// R2 对象存储
//
// 关键设计：
//  · 上传走「预签名 URL」，浏览器直传 R2，文件不经过应用服务器
//    —— 小规格主机的带宽和内存都不该浪费在转发文件上
//  · 私有桶只用短期签名 URL 访问；公开桶放已发布的成品图
//    （Meta 抓图要求可公开访问的 URL）
//  · 路径强制带 tenant/{id}/ 前缀，禁止业务代码自行拼路径
// ============================================================
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, CopyObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { getSettings } from './settings'

export interface R2Config {
  endpoint?: string
  region: string
  forcePathStyle?: boolean
  accessKeyId: string
  secretAccessKey: string
  bucketPrivate: string
  bucketPublic: string
  publicBaseUrl?: string
}

export async function loadR2Config(tenantId: string): Promise<R2Config> {
  const s = await getSettings(tenantId, [
    'storage_provider', 'storage_endpoint', 'storage_region',
    'r2_account_id', 'r2_access_key_id', 'r2_secret_access_key',
    'r2_bucket_private', 'r2_bucket_public', 'r2_public_base_url',
  ])
  const provider = s.storage_provider ?? 'r2'
  if (!['r2', 's3', 'local'].includes(provider)) throw new Error('请选择有效的存储方式')
  const isR2 = provider === 'r2'
  if (!s.r2_access_key_id || !s.r2_secret_access_key || (isR2 && !s.r2_account_id) ||
      (provider === 'local' && !s.storage_endpoint) || (!isR2 && !s.storage_region)) {
    throw new Error('素材存储尚未配置完整，请到「系统配置 → 素材存储」填写')
  }
  let endpoint: string | undefined
  if (isR2) {
    if (!/^[a-z0-9]+$/i.test(s.r2_account_id!)) throw new Error('R2 账号编号格式不正确')
    endpoint = `https://${s.r2_account_id}.r2.cloudflarestorage.com`
  } else if (s.storage_endpoint) {
    try {
      const url = new URL(s.storage_endpoint)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error()
      endpoint = url.origin
    } catch {
      throw new Error('存储服务地址应为 HTTP 或 HTTPS 服务根地址')
    }
  }
  return {
    endpoint,
    region: isR2 ? 'auto' : s.storage_region!,
    forcePathStyle: !isR2 && Boolean(endpoint),
    accessKeyId: s.r2_access_key_id,
    secretAccessKey: s.r2_secret_access_key,
    bucketPrivate: s.r2_bucket_private ?? 'assets-private',
    bucketPublic: s.r2_bucket_public ?? 'assets-public',
    publicBaseUrl: s.r2_public_base_url,
  }
}

function clientOf(cfg: R2Config, directUpload = false): S3Client {
  return new S3Client({
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    // 未提供正文的预签名不能让SDK按空文件附带CRC32，否则非空文件会校验失败。
    requestChecksumCalculation: directUpload ? 'WHEN_REQUIRED' : 'WHEN_SUPPORTED',
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  })
}

/** 素材对象路径。强制租户前缀，防止跨租户越权。 */
export function materialKey(tenantId: string, id: string, ext: string): string {
  const d = new Date()
  const ym = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  return `tenant/${tenantId}/material/${ym}/${id}${ext}`
}

/** 渲染成品路径（公开桶） */
export function renderKey(tenantId: string, contentId: string, name: string): string {
  return `tenant/${tenantId}/render/${contentId}/${name}`
}

/** 浏览器直传用的预签名 PUT URL */
export async function presignUpload(
  cfg: R2Config, key: string, contentType: string, ttl = 600, size?: number,
): Promise<string> {
  return getSignedUrl(
    clientOf(cfg, size !== undefined),
    new PutObjectCommand({ Bucket: cfg.bucketPrivate, Key: key, ContentType: contentType, ...(size ? {ContentLength:size} : {}) }),
    { expiresIn: ttl, ...(size !== undefined ? {signableHeaders:new Set(['content-type','content-length'])} : {}) },
  )
}

export async function inspectObject(cfg: R2Config, key: string) {
  const result = await clientOf(cfg).send(new HeadObjectCommand({ Bucket: cfg.bucketPrivate, Key: key }))
  return { size: result.ContentLength ?? 0, type: result.ContentType ?? '', etag:result.ETag ?? '' }
}

/** 私有对象的短期读取 URL */
export async function presignDownload(
  cfg: R2Config, key: string, ttl = 900,
): Promise<string> {
  return getSignedUrl(
    clientOf(cfg),
    new GetObjectCommand({ Bucket: cfg.bucketPrivate, Key: key }),
    { expiresIn: ttl },
  )
}

/** 批量签名，用于图库列表 */
export async function presignMany(
  cfg: R2Config, keys: string[],
  // 1 小时：图库页一开就是半天，15 分钟过期害得详情图空白（踩过一次）
  ttl = 3600,
): Promise<Record<string, string>> {
  const c = clientOf(cfg)
  const out = await Promise.all(
    keys.map(async (k) => [
      k,
      await getSignedUrl(c, new GetObjectCommand({ Bucket: cfg.bucketPrivate, Key: k }), { expiresIn: ttl }),
    ] as const),
  )
  return Object.fromEntries(out)
}

/** 服务端直接写对象。渲染成品由服务器生成，不经过浏览器 */
export async function putObject(
  cfg: R2Config, key: string, body: Buffer, contentType: string, isPublic = false,
): Promise<void> {
  await clientOf(cfg).send(
    new PutObjectCommand({
      Bucket: isPublic ? cfg.bucketPublic : cfg.bucketPrivate,
      Key: key,
      Body: body,
      ContentType: contentType,
      // 成品按内容寻址，长期缓存没问题
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  )
}

export async function deleteObject(cfg: R2Config, key: string, isPublic = false): Promise<void> {
  await clientOf(cfg).send(
    new DeleteObjectCommand({
      Bucket: isPublic ? cfg.bucketPublic : cfg.bucketPrivate,
      Key: key,
    }),
  )
}

/** 已发布成品的公开 URL（Meta 抓图要用） */
export function publicUrl(cfg: R2Config, key: string): string | null {
  return cfg.publicBaseUrl ? `${cfg.publicBaseUrl.replace(/\/$/, '')}/${key}` : null
}

/** 上传凭证只能写临时对象；校验后条件复制，旧签名不能覆盖已入库原图。 */
export async function inspectUploadBytes(cfg:R2Config,key:string,etag:string,video:boolean){
 const r=await clientOf(cfg).send(new GetObjectCommand({Bucket:cfg.bucketPrivate,Key:key,IfMatch:etag,...(video?{Range:'bytes=0-65535'}:{})}))
 if(!r.Body)throw new Error('文件尚未上传')
 return Buffer.from(await r.Body.transformToByteArray())
}
export async function sealUpload(cfg:R2Config,from:string,to:string,etag:string){
 await clientOf(cfg).send(new CopyObjectCommand({Bucket:cfg.bucketPrivate,Key:to,CopySource:`${cfg.bucketPrivate}/${from}`,CopySourceIfMatch:etag}))
}
