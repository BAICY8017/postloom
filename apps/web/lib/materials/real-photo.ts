export function isGeneratedMaterial(m:{source?:unknown;gen_meta?:unknown}){const g=(m.gen_meta||{}) as Record<string,unknown>;return m.source==='generated'||!!(g.prompt||g.model)}
export const REAL_PHOTO_SOURCES=['own','licensed','supplier','customer','stock']
export interface PhotoEvidence {id:string;title:string;storage_key:string;source:string;usable:boolean;ai_status:string;ai_is_travel_asset?:boolean|null;license_expire_at?:string|null;portrait_consent?:boolean;ai_has_face?:boolean|null;width?:number;height?:number;ai_fit_ratios?:string[];[key:string]:unknown}
export function eligibleRealPhoto(m:PhotoEvidence,ratio?:string){
  if(isGeneratedMaterial(m)||(m.gen_meta as Record<string,unknown>|null)?.inspiration_only)return false
  if(!REAL_PHOTO_SOURCES.includes(m.source)||!m.usable||m.ai_status!=='done'||m.ai_is_travel_asset===false)return false
  if(m.license_expire_at&&m.license_expire_at<new Date().toISOString().slice(0,10))return false
  if(m.ai_has_face&&!m.portrait_consent)return false
  if(ratio){const [w,h]=ratio.split(':').map(Number);if(w&&h&&!m.ai_fit_ratios?.includes(ratio)&&(!m.width||!m.height||Math.abs(m.width/m.height-w/h)>.12))return false}
  return true
}
export function sourcePriority(source:string){return source==='own'?0:REAL_PHOTO_SOURCES.includes(source)?1:2}
