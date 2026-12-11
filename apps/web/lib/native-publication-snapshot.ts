import {createSupabaseAdmin} from './supabase/server'
import {EMPTY_NATIVE,type NativeSnapshot} from './native-publications'
export async function readNativePublicationSnapshot(tenantId:string):Promise<NativeSnapshot>{
 const {data,error}=await createSupabaseAdmin().from('native_publication_snapshot').select('channels,attempted_at,requested_at').eq('tenant_id',tenantId).maybeSingle()
 if(error)throw new Error('账号发布记录读取失败')
 return data?.channels?data as NativeSnapshot:{...EMPTY_NATIVE,channels:[]}
}
export async function requestNativePublicationSync(tenantId:string){
 const {error}=await createSupabaseAdmin().rpc('request_native_publication_sync',{p_tenant:tenantId})
 if(error)throw new Error('账号同步请求未保存')
}
