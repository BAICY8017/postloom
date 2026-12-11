import {xPublicUrl} from './publish-confirmation'
/** 仅识别完整原帖，拒绝主页、登录页及任意外站；不抓取用户网址。 */
export function browserPublicationUrl(platform:string,value:unknown):string|null {
 if(platform==='x')return xPublicUrl(value)
 if(typeof value!=='string'||value.length>2048)return null
 try {
  const u=new URL(value.trim())
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)return null
  if(platform==='instagram'&&['instagram.com','www.instagram.com'].includes(u.hostname)&&/^\/(p|reel)\/[\w-]+\/?$/.test(u.pathname))return 'https://www.instagram.com'+u.pathname.replace(/\/$/,'')+'/'
  if(platform==='threads'&&['threads.com','www.threads.com','threads.net','www.threads.net'].includes(u.hostname)&&/^\/@[\w.]+\/post\/[\w-]+\/?$/.test(u.pathname))return 'https://www.threads.com'+u.pathname.replace(/\/$/,'')
  if(platform==='facebook'&&['facebook.com','www.facebook.com'].includes(u.hostname)){
   if(/^\/(\d+|[\w.]+)\/posts\/[\w]+\/?$/.test(u.pathname))return 'https://www.facebook.com'+u.pathname.replace(/\/$/,'')
   const story=u.searchParams.get('story_fbid'),id=u.searchParams.get('id')
   if(u.pathname==='/permalink.php'&&story&&/^(\d+|pfbid[\w]+)$/.test(story)&&id&&/^\d+$/.test(id))return 'https://www.facebook.com/permalink.php?story_fbid='+story+'&id='+id
  }
  return null
 }catch{return null}
}
