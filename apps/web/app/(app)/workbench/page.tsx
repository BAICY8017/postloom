import Link from 'next/link'
import {DailyOverview} from '../daily-overview'
import '../workbench.css'
export default function Workbench(){
 return <div className="workbench ops-page"><header className="ops-head"><div><div className="ops-kicker">今日运营</div><h1>今天的工作，从排期开始</h1><p>先安排，再制作与发布。完成多少、还剩多少，以真实结果为准。</p></div><Link className="btn" href="/">查看总看板 →</Link></header><DailyOverview/><section aria-label="常用工作入口"><div className="ops-section-head"><h2>按你要做的事进入</h2><span className="ops-support">新任务从排期开始，已有内容沿用原稿</span></div><div className="workbench-shortcuts">{[
 ['/schedule','01','安排今天的任务','确定平台、语言、选题和执行时间'],['/content','02','继续做内容','找到原稿、检查图片视频和正文'],['/publish?status=attention','03','处理发布问题','核对失败原因、补原帖链接、结案'],['/materials','素材','使用自己的图片','上传自有或授权图片，按地点和季节查找'],['/publish?status=inbox','交付','查 TikTok 收件匣','核对已送达的视频，手机发布后登记原帖'],['/analytics','复盘','看内容表现','查看账号数据，找出值得继续做的主题'],
 ].map(([href,no,title,description])=><Link href={href} key={href}><span>{no}</span><h3>{title} <i>↗</i></h3><p>{description}</p></Link>)}</div></section></div>
}
