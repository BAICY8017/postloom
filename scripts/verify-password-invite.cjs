// 离线替身覆盖邀请、租户权限和表单状态；不生成真实凭据，不改任何人的密码。
// 未配置数据库时中间件会先把页面引到安装页；这里验证的是已配置后的邀请流程。
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://fixture.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= 'fixture'
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText, f)
let authorized = true, dbError = false, linkError = false, generated = 0, linkedEmail = ''
// 认证账号、本工作区成员、其它工作区归属分开造数：路由只能按认证账号的编号判断，不能看业务表里可自改的邮箱。
const authUsers = [{ id: 'u-member', email: 'member@example.test' }, { id: 'u-outsider', email: 'outsider@example.test' }, { id: 'u-shared', email: 'shared@example.test' }]
const members = [{ id: 'm-member', user_id: 'u-member' }, { id: 'm-shared', user_id: 'u-shared' }]
let elsewhere = new Set(['u-shared']), countError = false
let states = [], cursor = 0, effects = [], sdkOptions, verified = 0, updated = 0, signedOut = 0, invalid = false, network = false
const db = { from(table) { assert.equal(table, 'membership'); const filters = []; let options; const q = {
  select(_c, o) { options = o; return q }, eq(k, v) { filters.push([k, v]); return q }, neq(k, v) { filters.push(['不等于' + k, v]); return q }, maybeSingle() { return q },
  then(resolve) {
    const value = key => filters.find(([k]) => k === key)?.[1]
    if (options?.head) {
      // 归属检查只数条数，且必须排除本租户、限定到具体账号。
      assert.equal(value('不等于tenant_id'), 'tenant'); assert(value('user_id'))
      return Promise.resolve({ count: countError ? null : elsewhere.has(value('user_id')) ? 1 : 0, error: countError ? {} : null }).then(resolve)
    }
    assert.equal(value('tenant_id'), 'tenant'); assert.equal(value('status'), 'active')
    const row = members.find(m => value('id') ? m.id === value('id') : m.user_id === value('user_id'))
    return Promise.resolve({ data: dbError ? null : row ?? null, error: dbError ? {} : null }).then(resolve)
  },
}; return q } }
const fakeClient = { auth: {
  admin: { listUsers: async ({ page }) => ({ data: { users: page === 1 ? authUsers : [] }, error: null }),
    getUserById: async id => ({ data: { user: authUsers.find(u => u.id === id) ?? null }, error: null }),
    generateLink: async (args) => {
    generated++; assert.equal(args.type, 'recovery'); linkedEmail = args.email
    return { data: { properties: { hashed_token: 'test-only-placeholder' } }, error: linkError ? {} : null }
  } },
  verifyOtp: async (args) => {
    verified++; assert.equal(args.type, 'recovery'); assert.equal(args.token_hash, 'test-only-placeholder')
    if (network) throw Error('offline')
    return { error: invalid ? { status: 403 } : null, data: invalid ? {} : { session: {}, user: { email: 'member@example.test' } } }
  },
  updateUser: async () => { updated++; return { error: null } },
  signOut: async ({scope}) => { assert.equal(scope, 'local'); signedOut++; return { error: null } },
} }
const original = Module._load
Module._load = function (req, parent, isMain) {
  if (req === '@/lib/supabase/server') return {
    requireAdmin: async () => ({ user: { id: 'admin', tenantId: 'tenant' }, deny: authorized ? null : { error: 'forbidden', status: 403 } }),
    createSupabaseAdmin: () => db, writeAudit: async () => {}, invalidateSessionCache() {},
  }
  if (req === '@supabase/supabase-js') return { createClient: (_url, _key, options) => { sdkOptions = options; return fakeClient } }
  if (req === '@supabase/ssr') return { createServerClient: () => { throw Error('公开邀请页不得验证已有会话') } }
  if (req === 'react') return {
    useRef(initial) { const i = cursor++; return states[i] ?? (states[i] = { current: initial }) },
    useState(initial) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], v => { states[i] = v }] },
    useEffect(fn) { effects.push(fn) },
  }
  if (req === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
  if (req.startsWith('@/')) return original.call(this, path.join(web, req.slice(2)), parent, isMain)
  if (req === 'next/server') return original.call(this, path.join(web, 'node_modules/next/server'), parent, isMain)
  return original.call(this, req, parent, isMain)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'offline-placeholder'
process.env.APP_BASE_URL = 'https://app.example.test'
const { PUT } = require(path.join(web, 'app/api/team/route.ts'))
const { middleware } = require(path.join(web, 'middleware.ts'))
const Page = require(path.join(web, 'app/set-password/page.tsx')).default
const { passwordInviteUrl } = require(path.join(web, 'lib/password-invite.ts'))
const { passwordIssues } = require(path.join(web, 'lib/password-policy.ts'))
function render() { cursor = 0; effects = []; const tree = Page(); effects.forEach(fn => fn()); return tree }
function find(tree, predicate) {
  if (!tree || typeof tree !== 'object') return null
  if (predicate(tree)) return tree
  const children = [tree.props?.children].flat(Infinity)
  for (const child of children) { const found = find(child, predicate); if (found) return found }
  return null
}
function mount(hash) {
  states = []; global.window = { location: { hash }, history: { replaceState(_a, _b, url) { assert.equal(url, '/set-password'); window.location.hash = '' } } }
  render(); return render()
}
const put = body => new Request('https://app.example.test/api/team', { method: 'PUT', body: JSON.stringify(body) })
const request = email => put({ email })
async function main() {
  assert.equal(passwordIssues('short').length > 0, true)
  const url = new URL(passwordInviteUrl('https://app.example.test/anything', 'test-only-placeholder'))
  assert.equal(url.pathname, '/set-password'); assert.equal(url.search, ''); assert(url.hash.includes('token_hash='))
  assert.equal((await middleware({nextUrl:{pathname:'/set-password'}})).status, 200)
  let result = await PUT(request('member@example.test')); assert.equal(result.status, 200)
  assert.equal(result.headers.get('cache-control'), 'no-store'); assert.equal((await result.json()).inviteLink, url.toString())
  assert.equal(linkedEmail, 'member@example.test')
  const before = generated
  assert.equal((await PUT(request('outsider@example.test'))).status, 403); assert.equal(generated, before)
  // 账号还属于其它工作区：按邮箱或按成员记录都不发链接。
  for (const body of [{ email: 'Shared@example.test' }, { id: 'm-shared' }]) {
    result = await PUT(put(body)); assert.equal(result.status, 403)
    const refused = await result.json(); assert(refused.error.includes('其它工作区')); assert(!('inviteLink' in refused))
  }
  assert.equal(generated, before, '不得为其它工作区的账号生成设密链接')
  countError = true; assert.equal((await PUT(request('member@example.test'))).status, 500); assert.equal(generated, before); countError = false
  // 归属解除后恢复可用；按成员记录发链接时，邮箱取认证账号的，不取请求里的。
  elsewhere = new Set(); result = await PUT(put({ id: 'm-shared', email: 'member@example.test' }))
  assert.equal(result.status, 200); assert.equal(linkedEmail, 'shared@example.test'); elsewhere = new Set(['u-shared'])
  assert.equal((await PUT(put({ id: 'm-unknown' }))).status, 403); assert.equal((await PUT(put({}))).status, 400)
  authorized = false; assert.equal((await PUT(request('member@example.test'))).status, 403); authorized = true
  dbError = true; assert.equal((await PUT(request('member@example.test'))).status, 500); dbError = false
  linkError = true; assert.equal((await PUT(request('member@example.test'))).status, 400); linkError = false
  let tree = mount(''); assert(find(tree, n => n.props?.role === 'alert')); assert.equal(verified, 0)
  tree = mount('#token_hash=test-only-placeholder')
  assert.deepEqual(sdkOptions.auth, { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'password-invite' })
  assert.equal(window.location.hash, ''); assert.equal(verified, 0)
  network = true; await find(tree, n => n.type === 'button').props.onClick(); network = false
  // onClick 的 void 包装需要等异步状态机完成。
  await new Promise(r => setImmediate(r)); tree = render(); assert(find(tree, n => n.props?.role === 'alert'))
  invalid = true; find(tree, n => n.type === 'button').props.onClick(); await new Promise(r => setImmediate(r)); invalid = false
  tree = render(); assert(!find(tree, n => n.type === 'form'))
  tree = mount('#token_hash=test-only-placeholder'); const button = find(tree, n => n.type === 'button')
  const prior = verified; button.props.onClick(); button.props.onClick(); await new Promise(r => setImmediate(r)); assert.equal(verified, prior + 1)
  tree = render(); assert(find(tree, n => n.type === 'form')); assert(find(tree, n => n.type === 'b' && n.props.children === 'member@example.test'))
  assert(find(tree, n => n.type === 'button').props.disabled)
  // 只在离线替身内临时产生输入，不记录、不保存、不发送真实凭据。
  const input = require('node:crypto').randomBytes(18).toString('base64') + 'aA1!'
  find(tree, n => n.props?.id === 'new-password').props.onChange({ target: { value: input } })
  find(tree, n => n.props?.id === 'confirm-password').props.onChange({ target: { value: input + 'x' } })
  tree = render(); assert(find(tree, n => n.type === 'button').props.disabled)
  find(tree, n => n.props?.id === 'confirm-password').props.onChange({ target: { value: input } })
  tree = render(); assert(!find(tree, n => n.type === 'button').props.disabled)
  await find(tree, n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  tree = render(); assert.equal(updated, 1); assert.equal(signedOut, 1); assert(find(tree, n => n.props?.role === 'status'))
  console.log('通过：匿名公开页、一次性链接不进查询参数、租户/管理员边界、其它工作区账号不发链接、失效与网络错误、重复验证保护、独立会话及离线设置成功。')
}
main().catch(() => { console.error('邀请流程回归未通过（不输出凭据或表单内容）'); process.exitCode = 1 })
