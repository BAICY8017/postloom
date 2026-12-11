// クイックスタート用の初期化。docker-compose.yml の init サービスから一度だけ実行される。
// 何度実行しても安全：既存のテーブル、管理者、入力済みの設定は上書きしない。
import { spawnSync } from 'node:child_process'
import { createCipheriv, createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { readdirSync, writeFileSync } from 'node:fs'

const env = name => {
  const value = process.env[name]
  if (!value) { console.error(`missing ${name}: start with scripts/quickstart.sh`); process.exit(1) }
  return value
}
// 値は必ず psql 変数で渡す。SQL に文字列として埋め込まない。
function psql(sql, vars = {}, { file } = {}) {
  const args = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1']
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`)
  if (file) args.push('-1', '-f', file)
  const run = spawnSync('psql', args, { input: file ? undefined : sql, encoding: 'utf8' })
  if (run.status !== 0) { console.error(run.stderr.split('\n').filter(l => !/NOTICE/.test(l)).join('\n')); process.exit(1) }
  return run.stdout.trim()
}

const repo = process.env.REPO_DIR || '/repo', runtime = process.env.RUNTIME_DIR || '/run/postloom'
if (psql("select to_regclass('public.tenant') is not null") !== 't') {
  // Supabase が用意するロールとスキーマを先に作り、そのうえでマイグレーションを順に適用する。
  psql('', {}, { file: `${repo}/scripts/ci-supabase-stub.sql` })
  for (const name of readdirSync(`${repo}/supabase/migrations`).filter(f => f.endsWith('.sql')).sort()) {
    psql('', {}, { file: `${repo}/supabase/migrations/${name}` })
    console.log(`migration applied: ${name}`)
  }
}
psql('', {}, { file: `${repo}/scripts/local-database-roles.sql` })
psql(`alter role workbench_rest password :'rest'; alter role workbench_auth password :'auth';`,
  { rest: env('REST_DB_PASSWORD'), auth: env('AUTH_DB_PASSWORD') })

// 最初の管理者。パスワードはアプリと同じ形式（scrypt:<salt>:<hash>）で保存する。
const email = env('ADMIN_EMAIL').toLowerCase()
let adminId = psql(`select id from auth.users where lower(email) = :'email'`, { email })
if (!adminId) {
  adminId = randomUUID()
  const salt = randomBytes(16).toString('hex')
  const hash = `scrypt:${salt}:${scryptSync(env('ADMIN_PASSWORD'), salt, 64).toString('hex')}`
  psql(`insert into auth.users(id, email, encrypted_password) values (:'id', :'email', :'hash')`, { id: adminId, email, hash })
  console.log(`admin created: ${email}`)
}
const run = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-v', 'workspace_slug=workspace',
  '-v', `workspace_name=${process.env.WORKSPACE_NAME || 'My workspace'}`, '-v', `admin_user_id=${adminId}`,
  '-f', `${repo}/scripts/bootstrap-workspace.sql`], { encoding: 'utf8' })
if (run.status !== 0) { console.error(run.stderr); process.exit(1) }
const tenant = psql(`select id from public.tenant where slug = 'workspace'`)

// 同梱のオブジェクトストレージを設定する。利用者がすでに設定を入れている場合は触らない。
const configured = psql(`select count(*) from public.app_setting where tenant_id = :'t' and key = 'r2_access_key_id' and value_enc is not null`, { t: tenant })
if (configured === '0') {
  const key = Buffer.from(env('CREDENTIAL_ENCRYPTION_KEY'), 'base64')
  const seal = plain => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), data].map(b => b.toString('base64')).join(':')
  }
  const endpoint = env('STORAGE_ENDPOINT')
  const plain = { storage_provider: 'local', storage_endpoint: endpoint, storage_region: 'us-east-1',
    r2_bucket_private: 'assets-private', r2_bucket_public: 'assets-public', r2_public_base_url: `${endpoint}/assets-public` }
  for (const [k, v] of Object.entries(plain)) psql(`update public.app_setting set value = :'v' where tenant_id = :'t' and key = :'k'`, { t: tenant, k, v })
  const secret = { r2_access_key_id: env('STORAGE_ACCESS_KEY'), r2_secret_access_key: env('STORAGE_SECRET_KEY') }
  for (const [k, v] of Object.entries(secret)) psql(`update public.app_setting set value = null, value_enc = :'v' where tenant_id = :'t' and key = :'k'`, { t: tenant, k, v: seal(v) })
  console.log('storage configured')
}
psql(`notify pgrst, 'reload schema'`)

// アプリが PostgREST を呼ぶためのトークン（service_role）。ボリューム内にだけ置き、ホストには出さない。
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role' })}`
const token = `${body}.${createHmac('sha256', env('REST_JWT_SECRET')).update(body).digest('base64url')}`
writeFileSync(`${runtime}/runtime.env`, `LOCAL_TENANT_ID=${tenant}\nLOCAL_DATABASE_REST_TOKEN=${token}\n`, { mode: 0o644 })
console.log('init done')
