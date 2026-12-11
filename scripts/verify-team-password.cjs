// 真实路由与表单配离线认证替身；输入仅在内存产生，不写文件、不输出、不连接真实账号。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText, f)
const memberId = '10000000-0000-4000-8000-000000000001'
const input = require('node:crypto').randomBytes(24).toString('base64') + 'aA1!'
let deny = null, member = { user_id: 'auth-member' }, readError = false, authFailure = '', listError = false
let existing = false, insertError = false, authUsers = [], created = [], updated = [], audits = [], invites = 0, inserts = 0, invalidations = 0, listed = []
let elsewhere = 0, countError = false, countQueries = 0
let stage = '初始化'
const auth = { admin: {
  async updateUserById(id, data) {
    updated.push({ id, data })
    if (authFailure === 'throw') throw new Error(input)
    return { error: authFailure ? { message: input } : null }
  },
  async listUsers({ page, perPage }) {
    listed.push(page)
    return { data: { users: authUsers.slice((page - 1) * perPage, page * perPage) }, error: listError ? {} : null }
  },
  async createUser(data) { created.push(data); return { data: { user: { id: 'new-auth', email: data.email } }, error: null } },
  async generateLink() { invites++; return { data: { properties: { hashed_token: 'offline-placeholder' } }, error: null } },
} }
const db = { auth, from(table) {
  assert.equal(table, 'membership')
  const filters = []; let columns, write, options
  const q = {
    select(c, o) { columns = c; options = o; return q }, eq(k, v) { filters.push([k, v]); return q }, neq(k, v) { filters.push(['不等于' + k, v]); return q }, maybeSingle() { return q },
    insert(data) { assert.equal(data.tenant_id, 'tenant'); assert.equal(data.user_id, 'new-auth'); write = data; inserts++; return q },
    then(resolve, reject) {
      if (write) return Promise.resolve({ error: insertError ? {} : null }).then(resolve, reject)
      if (options?.head) {
        // 「是否还属于其它工作区」是唯一允许不带本租户等值条件的查询：只数条数，并且必须排除本租户、限定到具体账号。
        assert.equal(options.count, 'exact'); assert.equal(columns, 'id'); countQueries++
        assert(filters.some(([k, v]) => k === '不等于tenant_id' && v === 'tenant')); assert(filters.some(([k]) => k === 'user_id'))
        return Promise.resolve({ count: countError ? null : elsewhere, data: null, error: countError ? {} : null }).then(resolve, reject)
      }
      assert(filters.some(([k, v]) => k === 'tenant_id' && v === 'tenant'))
      if (columns === 'user_id') {
        assert(filters.some(([k, v]) => k === 'id' && v === memberId))
        assert(filters.some(([k, v]) => k === 'status' && v === 'active'))
      }
      return Promise.resolve({ data: columns === 'user_id' ? member : existing ? { id: memberId } : null, error: readError ? {} : null }).then(resolve, reject)
    },
  }; return q
} }
let states = [], cursor = 0, effects = [], memo = [], runEffects = false
const original = Module._load
Module._load = function (r, p, m) {
  if (r === '@/lib/supabase/server') return {
    requireAdmin: async () => ({ user: { id: 'actor', tenantId: 'tenant' }, deny }), createSupabaseAdmin: () => db,
    writeAudit: async a => { audits.push(a) }, invalidateSessionCache: () => { invalidations++ },
  }
  if (r === '@supabase/supabase-js') return { createClient: () => ({ auth }) }
  if (r === 'react') return {
    useState(initial) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v }] },
    useRef(initial) { const i = cursor++; return states[i] ?? (states[i] = { current: initial }) },
    useCallback(fn) { const i = cursor++; return memo[i] ?? (memo[i] = fn) },
    useEffect(fn) { if (runEffects) effects.push(fn) },
  }
  if (r === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
  if (r.startsWith('@/')) return original.call(this, path.join(web, r.slice(2)), p, m)
  if (r === 'next/server') return original.call(this, path.join(web, 'node_modules/next/server'), p, m)
  return original.call(this, r, p, m)
}
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'offline-placeholder'
const team = require(path.join(web, 'app/api/team/route.ts'))
const reset = require(path.join(web, 'app/api/team/password/route.ts')).POST
const Page = require(path.join(web, 'app/(app)/team/page.tsx')).default
const req = body => new Request('https://fixture.invalid/api/team', { method: 'POST', body: JSON.stringify(body) })
async function safeBody(response) {
  const text = await response.text(); assert(!text.includes(input)); return JSON.parse(text)
}
function find(tree, predicate) {
  if (!tree || typeof tree !== 'object') return null
  if (predicate(tree)) return tree
  if (typeof tree.type === 'function') return find(tree.type(tree.props), predicate)
  for (const child of [tree.props?.children].flat(Infinity)) { const found = find(child, predicate); if (found) return found }
  return null
}
function render() { cursor = 0; effects = []; const tree = Page(); effects.forEach(fn => fn()); runEffects = false; return tree }
const tick = () => new Promise(resolve => setImmediate(resolve))
const button = (tree, label) => find(tree, n => n.type === 'button' && n.props.children === label)
async function main() {
  stage = '管理员与成员边界'
  for (const status of [401, 403]) {
    deny = { status, error: '未授权' }; assert.equal((await reset(req({ id: memberId, password: input }))).status, status)
    assert.equal((await team.POST(req({ account: 'new@example.test', password: input }))).status, status)
  }
  deny = null; assert.equal(updated.length, 0); assert.equal(created.length, 0)
  for (const password of [undefined, '', 'short', null, {}, 'x'.repeat(129)]) {
    assert.equal((await reset(req({ id: memberId, password }))).status, 400)
    if (password !== undefined) assert.equal((await team.POST(req({ account: 'new@example.test', password }))).status, 400)
  }
  assert.equal((await reset(req({ id: 'auth-member', password: input }))).status, 400)
  member = null; assert.equal((await reset(req({ id: memberId, password: input }))).status, 403)
  member = { user_id: 'auth-member' }; readError = true
  assert.equal((await reset(req({ id: memberId, password: input }))).status, 503); readError = false
  assert.equal(updated.length, 0)
  stage = '真实改密调用与不泄露输入'
  let response = await reset(req({ id: memberId, user_id: 'outsider', password: input, role: 'admin' }))
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal((await safeBody(response)).ok, true)
  assert.equal(updated[0].id, 'auth-member'); assert.deepEqual(Object.keys(updated[0].data), ['password']); assert(updated[0].data.password === input)
  assert.equal(invalidations, 1); assert.equal(audits[0].entityId, memberId); assert.equal(audits[0].action, 'set_member_password'); assert(!JSON.stringify(audits).includes(input))
  for (const mode of ['error', 'throw']) {
    authFailure = mode; response = await reset(req({ id: memberId, password: input }))
    assert.equal(response.status, mode === 'error' ? 400 : 503); await safeBody(response)
  }
  assert.equal(audits.length, 1); authFailure = ''
  stage = '创建时设密且不生成重设链接'
  response = await team.POST(req({ account: 'New.Operator@example.test', name: '离线成员', role: 'member', password: input }))
  assert.equal(response.status, 200); assert.equal((await safeBody(response)).passwordSet, true)
  assert.equal(created.length, 1); assert.equal(created[0].email, 'new.operator@example.test'); assert.equal(created[0].email_confirm, true); assert(created[0].password === input)
  assert.equal(invites, 0); assert.equal(inserts, 1); assert(!JSON.stringify(audits).includes(input))
  stage = '已有账号与分页不误覆盖'
  authUsers = [...Array.from({ length: 200 }, (_, i) => ({ id: String(i), email: `u${i}@example.test` })), { id: 'new-auth', email: 'existing@example.test' }]
  listed = []; response = await team.POST(req({ account: 'existing@example.test', password: input }))
  assert.equal(response.status, 409); assert.deepEqual(listed, [1, 2]); assert.equal(created.length, 1)
  assert.equal(inserts, 1); existing = true
  assert.equal((await team.POST(req({ account: 'existing@example.test' }))).status, 409); existing = false
  listError = true; assert.equal((await team.POST(req({ account: 'new@example.test', password: input }))).status, 503); listError = false
  stage = '保留邀请方式与失败反馈'
  authUsers = []; response = await team.POST(req({ account: 'invited@example.test' }))
  assert.equal(response.status, 200); assert((await safeBody(response)).inviteLink); assert(!('password' in created.at(-1))); assert.equal(invites, 1)
  insertError = true; response = await team.POST(req({ account: 'other@example.test', password: input })); assert.equal(response.status, 500); assert(!(await safeBody(response)).passwordSet); insertError = false

  stage = '账号还属于其它工作区时不发链接也不能改密'
  authUsers = [{ id: 'new-auth', email: 'shared@example.test' }]
  let marks = { invites, inserts, updated: updated.length, audits: audits.length }
  countError = true; assert.equal((await team.POST(req({ account: 'shared@example.test' }))).status, 503)
  assert.equal(inserts, marks.inserts, '核对不了归属时不能先把人加进来'); countError = false
  elsewhere = 1; response = await team.POST(req({ account: 'Shared@example.test', role: 'member' }))
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store')
  let joined = await safeBody(response)
  assert.equal(joined.shared, true); assert(!('inviteLink' in joined)); assert(!joined.passwordSet); assert(joined.hint.includes('其它工作区'))
  assert.equal(invites, marks.invites, '不得为其它工作区的账号生成设密链接'); assert.equal(inserts, marks.inserts + 1)
  assert.equal(audits.at(-1).after.password_method, '沿用本人原密码')
  response = await reset(req({ id: memberId, password: input }))
  assert.equal(response.status, 403); assert((await safeBody(response)).error.includes('其它工作区'))
  assert.equal(updated.length, marks.updated, '不得重设其它工作区账号的密码'); assert.equal(audits.length, marks.audits + 1)
  countError = true; assert.equal((await reset(req({ id: memberId, password: input }))).status, 503); countError = false
  assert.equal(updated.length, marks.updated)
  // 同一个已有账号不属于其它工作区时，仍按原来的邀请方式拿到链接。
  elsewhere = 0; response = await team.POST(req({ account: 'shared@example.test' }))
  assert.equal(response.status, 200); assert((await safeBody(response)).inviteLink); assert.equal(invites, marks.invites + 1)
  assert(countQueries >= 5); authUsers = []

  stage = '真实表单校验与提交状态'
  let requests = [], failed = false, pending
  global.fetch = async (url, options) => {
    if (!options) return { ok: true, json: async () => ({ me: 'actor', members: [{ id: memberId, role: 'member', status: 'active', user: { id: 'auth-member', email: 'member@example.test', name: '离线成员' } }] }) }
    requests.push({ url, body: JSON.parse(options.body) })
    if (failed) throw Error('offline')
    if (pending) await pending
    return { ok: true, json: async () => ({ ok: true, passwordSet: true, email: 'new@example.test' }) }
  }
  runEffects = true; render(); await tick(); let tree = render()
  assert(button(tree, '添加成员并设置密码').props.disabled)
  find(tree, n => n.props?.['aria-label'] === '新成员账号').props.onChange({ target: { value: 'new' } })
  find(tree, n => n.props?.id === 'new-member-password').props.onChange({ target: { value: input } })
  find(tree, n => n.props?.id === 'new-member-confirmation').props.onChange({ target: { value: input + 'x' } })
  tree = render(); assert(button(tree, '添加成员并设置密码').props.disabled)
  find(tree, n => n.props?.id === 'new-member-confirmation').props.onChange({ target: { value: input } })
  tree = render(); assert(!button(tree, '添加成员并设置密码').props.disabled)
  let release; pending = new Promise(resolve => { release = resolve })
  const form = find(tree, n => n.type === 'form'); form.props.onSubmit({ preventDefault() {} }); form.props.onSubmit({ preventDefault() {} })
  assert.equal(requests.length, 1); release(); pending = null; await tick(); tree = render()
  assert.equal(find(tree, n => n.props?.id === 'new-member-password').props.value, '')
  assert(find(tree, n => n.props?.role === 'status'))
  button(tree, '设置密码').props.onClick(); tree = render()
  find(tree, n => n.props?.id === 'existing-member-password').props.onChange({ target: { value: input } })
  find(tree, n => n.props?.id === 'existing-member-confirmation').props.onChange({ target: { value: input } })
  tree = render(); failed = true
  find(tree, n => n.type === 'form' && find(n, c => c.props?.id === 'existing-member-password')).props.onSubmit({ preventDefault() {} })
  await tick(); tree = render(); assert(find(tree, n => n.props?.role === 'alert')); assert(!button(tree, '保存密码').props.disabled)
  failed = false; find(tree, n => n.type === 'form' && find(n, c => c.props?.id === 'existing-member-password')).props.onSubmit({ preventDefault() {} })
  await tick(); tree = render(); assert(!find(tree, n => n.props?.id === 'existing-member-password'))
  assert.equal(requests.at(-1).url, '/api/team/password'); assert.equal(requests.at(-1).body.id, memberId)
  button(tree, '设置密码').props.onClick(); tree = render()
  assert.equal(find(tree, n => n.props?.id === 'existing-member-password').props.value, '')
  button(tree, '取消').props.onClick(); tree = render()
  find(tree, n => n.props?.type === 'radio' && n.props.value === 'invite').props.onChange(); tree = render()
  assert(!find(tree, n => n.props?.id === 'new-member-password')); assert(button(tree, '添加成员并生成链接'))
  console.log('成员设密通过：管理员与租户边界、强度校验、创建即设密、已有账号不覆盖、其它工作区账号不发链接不改密、分页与认证失败、无明文回传或审计、重复提交保护、成功清空、网络恢复、取消及邀请方式。')
}
main().catch(() => { console.error(`成员设密回归未通过：${stage}（不输出输入或响应详情）`); process.exitCode = 1 })
