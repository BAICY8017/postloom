import Link from 'next/link'
import {pathActive} from '@/lib/workspace-view'
import './operations.css'
export function OperationsNav({path}:{path:string}){
 const steps=[['/schedule','排任务','确定今天的选题与配额'],['/content','做内容','制作图片、视频与正文'],['/publish','发布交付','核对原帖与收件匣'],['/analytics','看表现','查看账号与单篇数据']]
 return <nav className="ops-nav ops-workflow" aria-label="每日工作流程"><Link href="/workbench" aria-current={path==='/workbench'?'page':undefined} className="ops-workflow-home">今日工作台</Link>{steps.map(([href,label,hint],i)=><Link key={href} href={href} title={hint} aria-current={pathActive(path,href)?'step':undefined}><span className="ops-step-number">{i+1}</span><span>{label}<small>{hint}</small></span></Link>)}</nav>
}
