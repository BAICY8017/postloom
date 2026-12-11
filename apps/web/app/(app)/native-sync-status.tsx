import type {nativeCoverage} from '@/lib/native-publications'
import { APP_TIMEZONE } from '@/lib/timezone'
const names:Record<string,string>={facebook:'Facebook',instagram:'Instagram',threads:'Threads',youtube:'YouTube',tiktok:'TikTok',x:'X'}
export function NativeSyncStatus({data}:{data?:ReturnType<typeof nativeCoverage>}){
 return <details style={{fontSize:12,lineHeight:1.8,margin:'12px 0',border:'1px solid var(--line)',borderRadius:8,padding:12}}>
  <summary>账号原生帖子同步{data?.channels.some(c=>c.state!=='ok'||c.stale)&&<span style={{color:'var(--warn)',marginLeft:8}}>{data.channels.filter(c=>c.state!=='ok'||c.stale).length} 个账号待检查</span>}{data?.requested?' · 已请求更新，等待下一轮后台核对':''}</summary>
  <p className="mute">每五分钟读取已授权账号的公开帖子，包括直接在社媒发布的内容。公开帖子按原帖去重；收件箱送达单独统计，不与公开数量相加。平台接口可能有延迟。</p>
  {!data?.channels.length&&<p>等待首次账号同步，当前显示发布服务与本站登记结果。</p>}
  {data?.channels.map(c=><p key={c.id} style={{margin:'6px 0',color:c.state!=='ok'||c.stale?'var(--warn)':'var(--mute)'}}><b>{names[c.platform]||c.platform} · {c.name}</b>：{c.message}{c.stale&&c.synced_at?'，上次数据已超过十五分钟':''}。{c.synced_at?`${c.public} 条公开；最近成功读取 ${new Date(c.synced_at).toLocaleString('zh-CN',{timeZone:APP_TIMEZONE,hour12:false})}（工作区时区）`:'尚未取得账号公开列表'}。{c.scope}。</p>)}
  <p className="mute">小红书目前没有可用的账号历史读取接口。未接通或受限账号不能视为已完整统计；其已登记记录仍保留。</p>
 </details>
}
