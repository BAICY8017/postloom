import {localDatabase,usesLocalDatabase} from './local-database'
const state=globalThis as unknown as {localAuthMaintenanceStarted?:boolean}
let busy=false
export async function sweepLocalAuth(){
 if(busy||!usesLocalDatabase())return
 busy=true
 try{
  const db=localDatabase()
  await db.query('DELETE FROM local_auth.session WHERE expires_at<now()')
  await db.query('DELETE FROM local_auth.recovery WHERE expires_at<now()')
  await db.query('DELETE FROM local_auth.login_attempt WHERE expires_at<now()')
 }catch{console.warn('[local-auth] 过期认证记录清理未完成，稍后重试')}
 finally{busy=false}
}
export function startLocalAuthMaintenance(){
 if(state.localAuthMaintenanceStarted||!usesLocalDatabase())return
 state.localAuthMaintenanceStarted=true
 setTimeout(()=>void sweepLocalAuth(),30000).unref()
 setInterval(()=>void sweepLocalAuth(),3600000).unref()
}
