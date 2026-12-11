import { mergePublicationRecords, publicationIdentity, type PublicationRecord } from './publication-records'
import { publicationBucket } from './publish-delivery'
export interface NativePost {id:string;url:string;text:string;published_at:string;state:'published'|'missing'}
export interface NativeChannel {id:string;platform:string;name:string;account_id?:string|null;status:string;posts:NativePost[];attempted_at:string;synced_at:string|null;scope:string;complete?:boolean}
export interface NativeSnapshot {channels:NativeChannel[];attempted_at:string|null;requested_at:string|null}
export const EMPTY_NATIVE:NativeSnapshot={channels:[],attempted_at:null,requested_at:null}

/** 公开帖子按原帖身份合并；收件箱送达是任务结果，不能假定和公开视频互不重叠。 */
export function withNativePublications(base:PublicationRecord[],snapshot:NativeSnapshot,includeExternal=true):PublicationRecord[]{
  const records=base.map(t=>({...t,delivery_success:['public','inbox'].includes(publicationBucket(t))} as PublicationRecord))
  const byUrl=new Map<string,number>()
  records.forEach((t,i)=>{for(const url of [t.source_url,t.published_url,t.manual_published_url]){const key=publicationIdentity(url);if(key)byUrl.set(key,i)}})
  for(const c of snapshot.channels)for(const p of c.posts){
    const key=publicationIdentity(p.url)
    if(!key?.startsWith(`${c.platform}:`))continue
    const index=byUrl.get(key),existing=index===undefined?null:records[index]
    if(!existing&&!includeExternal)continue
    if(existing&&c.account_id&&existing.account_id&&c.account_id!==existing.account_id)continue
    if(existing&&p.state==='missing'&&Date.parse(existing.postiz_checked_at||'')>Date.parse(c.synced_at||''))continue
    const t:PublicationRecord=existing||{id:`native:${c.id}:${p.id}`,content_id:null,account_id:c.account_id||null,account_name:c.name,platform:c.platform,created_at:p.published_at,external_record:true,status:'published',caption:p.text,content_title:p.text.split('\n').find(s=>s.trim()&&!/^https?:\/\//.test(s))?.slice(0,100)||'社媒账号公开帖子',delivery_success:false}
    const record:PublicationRecord={...t,native_verified:true,native_only:!t.postiz_post_id||t.postiz_post_id.startsWith('native:'),snapshot_only:t.snapshot_only||!t.postiz_post_id||publicationBucket(t)==='inbox',
      postiz_post_id:t.postiz_post_id||`native:${c.id}:${p.id}`,postiz_status:p.state,source_url:p.url,published_url:p.state==='published'?p.url:null,
      native_published_at:p.published_at,postiz_checked_at:c.synced_at,postiz_synced_at:c.synced_at,postiz_sync_error:p.state==='missing'?'账号接口本次未返回该帖子，请核对原帖。':null,error:null}
    if(index===undefined){byUrl.set(key,records.length);records.push(record)}else records[index]=record
  }
  // 完整账号列表也要核对首次接入前的旧帖。发布服务会一直保留 PUBLISHED，不能拿它证明删帖后仍公开。
  for(const c of snapshot.channels){
    if(!c.account_id||!c.synced_at||!(c.complete||c.status==='ok'))continue
    const seen=new Set(c.posts.filter(p=>p.state==='published').map(p=>publicationIdentity(p.url)))
    for(let i=0;i<records.length;i++){
      const t=records[i],key=publicationIdentity(t.source_url||t.published_url)
      // 补发会继承已过期的计划时间；只有实际建立、提交或公开时间才能判断是否晚于账号快照。
      const published=Math.max(...[t.source_published_at,t.published_at,t.submitted_at,t.created_at]
        .map(value=>Date.parse(String(value||''))).filter(Number.isFinite))
      if(t.account_id!==c.account_id||publicationBucket(t)!=='public'||!key?.startsWith(`${c.platform}:`)||seen.has(key))continue
      // 读取后才发布的帖子等下一轮核对，不用旧列表否定新发布结果。
      if(!Number.isFinite(published)||published>Date.parse(c.synced_at))continue
      records[i]={...t,native_verified:true,source_url:t.source_url||t.published_url,published_url:null,postiz_status:'missing',postiz_checked_at:c.synced_at,
        postiz_sync_error:'账号完整公开列表未返回这条旧帖，请核对原帖是否已删除或改为非公开。'}
    }
  }
  return mergePublicationRecords(records,[])
}
export function nativeCoverage(snapshot:NativeSnapshot){
  const messages:Record<string,string>={ok:'已同步',limited:'接口历史范围有限',credits:'平台接口额度不足，等待恢复',authorization:'账号读取授权不可用',error:'本轮读取失败，保留上次结果'}
  return {requested:!!snapshot.requested_at&&Date.parse(snapshot.requested_at)>(Date.parse(snapshot.attempted_at||'')||0),channels:snapshot.channels.map(c=>({id:c.id,platform:c.platform,name:c.name,state:c.status,
    message:messages[c.status]||'等待同步',synced_at:c.synced_at,stale:!c.synced_at||Date.now()-Date.parse(c.synced_at)>15*60000,scope:c.scope,public:c.posts.filter(p=>p.state==='published').length}))}
}
