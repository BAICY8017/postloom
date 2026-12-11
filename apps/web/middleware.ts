// ============================================================
// 会话刷新 + 路由保护
//
// 只管页面，不管 /api/*。
// 接口本来就自己鉴权，而且对接口来说返回 401 JSON 比 307 跳登录页更正确。
//
// 为什么用 getClaims 而不是 getUser：
// getUser 每次都要打一趟 Supabase 的 auth 端点，比页面本身慢一到两个数量级，
// 每次点击的等待里绝大部分是在等这趟鉴权。
// 项目的 JWT 用非对称签发时，getClaims 可以用 JWKS 在本地
// 验签，公钥拉一次就缓存，正常路径零网络往返。
// ============================================================
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

// 通用版没有任何匿名业务入口；除登录与健康检查外一律要求会话。
const PUBLIC_PATHS = ['/login', '/api/health']

export async function middleware(req: NextRequest) {
  if(req.nextUrl.pathname.startsWith('/api/')){
    // API 自行鉴权；这里只为新的 Cookie 会话统一拦截跨源写入，不增加查库请求。
    if(process.env.LOCAL_DATABASE_URL&&!['GET','HEAD','OPTIONS'].includes(req.method)&&req.cookies.get('workbench_session')){
      const origin=new URL(process.env.APP_BASE_URL||req.nextUrl.origin).origin
      if(req.headers.get('origin')!==origin)return NextResponse.json({error:'请求来源不正确'},{status:403})
    }
    return NextResponse.next()
  }
  if (req.nextUrl.pathname === '/setup/database') return NextResponse.next()
  if (!process.env.LOCAL_DATABASE_URL &&
      (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    return NextResponse.redirect(new URL('/setup/database', req.url))
  }

  // 邀请页必须先于会话验证打开；恢复凭据只由本人点击后在浏览器兑换。
  if (req.nextUrl.pathname === '/set-password') return NextResponse.next()
  if(process.env.LOCAL_DATABASE_URL){
    // Cookie 只作页面跳转提示；真实会话与租户权限仍由服务端布局及每条 API 查库验证。
    // 登录页始终允许打开，避免过期 Cookie 在布局与登录页之间形成重定向循环。
    const path=req.nextUrl.pathname
    const publicPath=PUBLIC_PATHS.some(p=>path===p||path.startsWith(p+'/'))
    if(!publicPath&&!req.cookies.get('workbench_session')){
      const url=req.nextUrl.clone();url.pathname='/login';url.searchParams.set('next',path);return NextResponse.redirect(url)
    }
    return NextResponse.next()
  }
  let res = NextResponse.next({ request: req })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value))
          res = NextResponse.next({ request: req })
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options))
        },
      },
    },
  )

  // 本地验签：验的是签名和过期时间，和 getUser 一样不接受伪造 token，
  // 区别只是不用为此多一次跨机房往返
  const { data: claims } = await supabase.auth.getClaims()
  const user = claims?.claims?.sub ? claims.claims : null
  const path = req.nextUrl.pathname
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + '/'))

  if (!user && !isPublic) {
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('next', path)
    return NextResponse.redirect(url)
  }
  if (user && path === '/login') {
    const url = req.nextUrl.clone()
    url.pathname = '/'
    url.searchParams.delete('next')
    return NextResponse.redirect(url)
  }
  return res
}

export const config = {
  // 排除 api、静态资源和图片
  matcher: [
    // i18n/ 是界面词典，登录页也要读，不能被引去登录。
    '/api/:path*',
    '/((?!api/|i18n/|_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:svg|png|jpg|jpeg|webp)$).*)',
  ],
}
