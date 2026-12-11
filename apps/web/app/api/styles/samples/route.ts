import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { styleSamples } from '@/lib/render/style-samples'

export const dynamic = 'force-dynamic'
// 首次要真渲染十六张，给足时间；之后全部命中缓存，毫秒级返回
export const maxDuration = 120

/**
 * 风格示例图。和 /api/styles 分开是故意的：
 * 卡片列表要立刻出来让人看到有哪些风格，示例图慢几秒再补上，
 * 而不是整个选择区空白十秒。
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  try {
    return NextResponse.json({ samples: await styleSamples(user.tenantId) })
  } catch (e) {
    // 示例图出不来不该挡住选风格，界面会退回 CSS 缩略图
    return NextResponse.json(
      { samples: {}, error: e instanceof Error ? e.message : '示例图生成失败' })
  }
}
