// 随机测试值只存在内存，不读取正式账号或配置。
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
const bcrypt = require(path.join(web, 'node_modules/bcryptjs'))
require.extensions['.ts'] = (mod, filename) => {
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  mod._compile(code, filename)
}
async function main() {
  const auth = require(path.join(web, 'lib/local-auth.ts'))
  const value = `Aa9!${crypto.randomBytes(32).toString('hex')}`
  const hash = await auth.hashLocalPassword(value)
  assert(hash.startsWith('scrypt:'))
  assert(await auth.verifyLocalPassword(value, hash))
  assert.equal(await auth.verifyLocalPassword(value + 'x', hash), false)
  assert.equal(await auth.verifyLocalPassword(value, 'scrypt:invalid:invalid'), false)
  assert.equal(await auth.verifyLocalPassword('x'.repeat(129), hash), false)
  const old = await bcrypt.hash(value, 10)
  assert(await auth.verifyLocalPassword(value, old))
  assert.equal(await auth.verifyLocalPassword('wrong', old), false)
  await assert.rejects(auth.hashLocalPassword('weak'))
  assert.equal(await auth.readLocalSession('malformed'), null)
  assert.equal(auth.digestToken(value).length, 64)
  assert.notEqual(auth.digestToken(value), auth.digestToken(value + 'x'))
  // 登录限速：内存替身只认本文件用到的几条语句，不连数据库。
  const attempts = new Map(), sessions = []
  const run = async (sql, params = []) => {
    if (sql.includes('INSERT INTO local_auth.login_attempt')) {
      attempts.set(params[0], (attempts.get(params[0]) || 0) + 1); return { rows: [{ attempts: attempts.get(params[0]) }] }
    }
    if (sql.includes('DELETE FROM local_auth.login_attempt')) { attempts.delete(params[0]); return { rows: [] } }
    if (sql.includes('FROM auth.users u')) return { rows: params[0] === 'owner@example.test' ? [{ id: 'user', encrypted_password: hash, tenant_id: 'tenant' }] : [] }
    if (sql.includes('INSERT INTO local_auth.session')) { sessions.push(params[1]); return { rows: [] } }
    return { rows: [] }
  }
  const store = require(path.join(web, 'lib/local-database.ts'))
  store.localDatabase = () => ({ query: run, connect: async () => ({ query: run, release() {} }) })
  const login = (password, source, email = 'Owner@Example.test') => auth.loginLocal(email, password, source)
  const sourceKey = source => auth.digestToken(`login:owner@example.test|${source}`)
  for (let i = 0; i < 9; i++) await assert.rejects(login('wrong', '198.51.100.7'), /账号或密码不正确/)
  // 输错九次后输对：能登录，且本来源的计数清零，不被之前的失败拖着。
  assert.equal(typeof await login(value, '198.51.100.7'), 'string'); assert.equal(sessions.length, 1)
  assert.equal(attempts.has(sourceKey('198.51.100.7')), false, '登录成功后要清掉邮箱+来源的计数')
  for (let i = 0; i < 10; i++) await assert.rejects(login('wrong', '198.51.100.7'), /账号或密码不正确/)
  await assert.rejects(login(value, '198.51.100.7'), /请求过于频繁/, '同一来源超过十次后即使密码正确也要等')
  // 别的来源把自己锁住，不影响本人从另一个来源登录。
  assert.equal(typeof await login(value, '203.0.113.9'), 'string', '其它来源的失败不能锁住本人')
  // 换来源也绕不过账号总量上限：前面已用 9+1+10+1=21 次（被来源层挡下的那次不进总量），再从不同来源试到第 50 次为止。
  const total = auth.digestToken('login-account:owner@example.test')
  assert.equal(attempts.get(total), 21, '成功登录不清总量计数')
  for (let i = 21; i < 50; i++) await assert.rejects(login('wrong', `192.0.2.${i}`), /账号或密码不正确/)
  await assert.rejects(login(value, '192.0.2.250'), /请求过于频繁/, '分布式尝试受账号总量上限约束')
  const route = fs.readFileSync(path.join(web, 'app/api/local-auth/[action]/route.ts'), 'utf8')
  assert(route.includes('loginLocal(body.email,body.password,ip)'), '登录限速要带上来源')
  console.log('本地密码检查通过：旧哈希兼容、新哈希匹配、错误及非法输入拒绝、会话摘要、登录限速按邮箱加来源计数且成功后清零、账号总量上限。')
}
main().catch(() => { console.error('本地认证隔离检查失败'); process.exitCode = 1 })
