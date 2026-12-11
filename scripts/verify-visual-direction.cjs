// 不调用模型和数据库，检查候选约束、内容传递、排除最近版式与旧配置兼容。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let seen,invalid=false
const original=Module._load
Module._load=function(req,parent,main){if(req==='./gateway')return {parseJson:JSON.parse,complete:async args=>{seen=JSON.parse(args.content[0].text);return JSON.stringify({id:invalid?'not-implemented':seen.candidates[0].id,reason:'依据器物细节选择克制画面',density:'light',mode:'chapters'})}};return original.call(this,req,parent,main)}
const {chooseVisualDirection}=require(path.join(web,'lib/ai/visual-direction.ts'))
const {normalizePosterOptions}=require(path.join(web,'lib/video/options.ts'))
async function main(){
 const image=await chooseVisualDirection({tenantId:'t',kind:'image',brief:'器物与手作，不含价格。',avoid:['classic','classic','warm','footer']})
 assert.equal(seen.source,'器物与手作，不含价格。');assert(!seen.candidates.some(s=>['classic','warm','footer'].includes(s.id)));assert.equal(image.mode,'chapters')
 await chooseVisualDirection({tenantId:'t',kind:'video',brief:'一段海岸观察',avoid:['frame','cinema','editorial']});assert.equal(seen.candidates.length,2);assert(!seen.candidates.some(s=>s.id==='frame'))
 invalid=true;await assert.rejects(chooseVisualDirection({tenantId:'t',kind:'image',brief:'原文'}),/自动版式未选定/)
 assert.equal(normalizePosterOptions({}).layout_mode,undefined,'旧稿保持原样，不自动变为自动选择')
 const saved=normalizePosterOptions({layout_mode:'auto',layout_reason:'器物细节',copy_voice:'culture'});assert.deepEqual(normalizePosterOptions(JSON.parse(JSON.stringify(saved))),saved)
 console.log('通过：内容实际传递、图片与视频候选白名单、最近样式排除、非法选择不伪报成功、旧稿兼容与选定结果持久化。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
