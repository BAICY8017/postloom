import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { STYLE_PACKS } from '@/lib/render/styles'

export const dynamic = 'force-dynamic'

/** 可选的风格包。定义在代码里（渲染要用），这里只是暴露给界面挑 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  return NextResponse.json({
    // 把版式轴一起给出去：界面的缩略图按这几个轴画，
    // 只给 id/name 的话十六张卡片长得一模一样，等于没得选
    styles: STYLE_PACKS.map((s) => ({
      id: s.id, name: s.name, note: s.note,
      anchor: s.anchor, align: s.align, accent: s.accent, frame: s.frame,
    })),
  })
}
