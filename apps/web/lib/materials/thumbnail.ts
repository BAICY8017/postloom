import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { loadR2Config, presignDownload } from '@/lib/r2'

// 只缓存小预览，不缓存原图；同图并发合流，冷启动最多三张同时解码，避免拖累生成任务。
const memory = new Map<string, {data:Buffer;at:number}>()
const running = new Map<string,Promise<Buffer>>()
const queue: Array<()=>void> = []
let active=0
async function limited<T>(work:()=>Promise<T>):Promise<T>{
  if(active>=3)await new Promise<void>(resolve=>queue.push(resolve));else active++
  try{return await work()}finally{const next=queue.shift();if(next)next();else active--}
}
export function thumbnailIdentity(tenant:string,id:string,key:string){return createHash('sha256').update([tenant,id,key,'480-webp-v1'].join('|')).digest('hex')}
async function readLimited(response:Response,max:number){
  if(!response.ok||Number(response.headers.get('content-length')||0)>max||!response.body)throw new Error('预览暂不可用')
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0
  try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>max)throw new Error('图片过大，请打开原图');chunks.push(part.value)}}finally{await reader.cancel().catch(()=>{})}
  return Buffer.concat(chunks)
}
export async function materialThumbnail(tenant:string,id:string,key:string):Promise<Buffer>{
  if(!key.startsWith(`tenant/${tenant}/`))throw new Error('素材路径不属于当前品牌')
  const hash=thumbnailIdentity(tenant,id,key),hit=memory.get(hash)
  if(hit&&Date.now()-hit.at<3600000){memory.delete(hash);memory.set(hash,hit);return hit.data}
  const current=running.get(hash);if(current)return current
  const promise=limited(async()=>{
    const cfg=await loadR2Config(tenant)
    const response=await fetch(await presignDownload(cfg,key,300),{signal:AbortSignal.timeout(20000),cache:'no-store'})
    const source=await readLimited(response,32*1024*1024)
    const data=await sharp(source,{limitInputPixels:60_000_000}).rotate().resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).webp({quality:72,effort:3}).toBuffer()
    memory.set(hash,{data,at:Date.now()})
    while(memory.size>160)memory.delete(memory.keys().next().value!)
    return data
  }).finally(()=>running.delete(hash))
  running.set(hash,promise);return promise
}
