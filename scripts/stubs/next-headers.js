// 验证脚本不在请求上下文里跑，lib/supabase/server 只是顶层 import 了 next/headers；真调到就报错
module.exports = { cookies: () => { throw new Error('脚本环境没有请求 cookies') }, headers: () => { throw new Error('脚本环境没有请求 headers') } }
