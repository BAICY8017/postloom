# 安装与初次配置

## 1. 准备数据库和管理员

**Supabase** 是推荐的安装路径。新建独立项目，把 `supabase/migrations/` 按文件名顺序应用到空库（Supabase CLI 的 `supabase db push`，或用 `psql "$DIRECT_URL" -f` 逐个执行）。迁移后在 Supabase Authentication 中创建管理员并复制用户 UUID，数据库触发器会建立对应的应用用户。

**本机 PostgreSQL（实验性）** 使用 `config/local-postgres.compose.yml` 中的 PostgreSQL 和 PostgREST，并由应用内置账号登录。纯空库还需要自行准备兼容的 `auth` schema、服务角色（见 `scripts/local-database-roles.sql`）和本机身份凭证，目前没有一键安装，不建议首次使用者选择。应用端需要 `LOCAL_DATABASE_URL`、`LOCAL_DATABASE_REST_URL`、`LOCAL_DATABASE_REST_TOKEN`、`LOCAL_TENANT_ID` 以及构建时的 `NEXT_PUBLIC_LOCAL_AUTH=true`。相关脚本各自做什么见下文「本机 PostgreSQL 的脚本」。

准备好数据库和已存在的应用用户后，以数据库管理员运行下方命令。在私密部署环境中提供 `DIRECT_URL`，以实际管理员 UUID 替换示例值。

```sh
psql "$DIRECT_URL" -X \
  -v workspace_slug=workspace \
  -v workspace_name='我的内容工作台' \
  -v admin_user_id='00000000-0000-0000-0000-000000000000' \
  -f scripts/bootstrap-workspace.sql
```

脚本创建品牌为空的工作区，并写入配置项定义、模型分工、文案资料栏目和四套内置版式；可以重复运行，已填写的内容不会被覆盖。应用环境中的 `DEFAULT_TENANT_SLUG` 应与 `workspace_slug` 一致，本机数据库模式另需使用命令输出的工作区 UUID。

### 用浏览器保存 Supabase 连接

在新安装目录完成迁移并运行上方的工作区和管理员初始化命令后，执行 `cd apps/web && npm ci && npm run setup`，打开 `http://127.0.0.1:3000/setup/database`。填写项目网址、前端公钥和服务端密钥。应用验证公开连接及工作区管理员后，写入仅本机可读的 `.env.local`。随后结束安装进程，用 `npm run dev` 启动。已有 `.env.local` 时由部署者通过私密环境配置更新。

- `npm run setup` 用的是 `变量=值 命令` 的写法，Windows 的 cmd 和 PowerShell 不认，请在 WSL 或 Git Bash 里运行。
- 安装页只接受 `https://<项目>.supabase.co` 形式的云端项目网址。自托管的 Supabase（自有域名或带端口的地址）过不了这一步，请按下一节手写 `.env.local`。

### 通过部署环境配置

以根目录的 `.env.example` 为模板，配置 `apps/web/.env.local`。设置私密的 32 字节 Base64 加密配置，供后台加密 API 凭证。开发启动前准备 Node.js 22，以及处理视频和 PDF 所需的 ffmpeg、Poppler。容器部署可用 `apps/web/Dockerfile` 构建镜像（构建参数见文件内说明），前面自行加反向代理和 HTTPS。

```sh
cd apps/web
npm ci
npm run dev
```

用管理员的完整邮箱登录，打开 **系统配置**。

## 2. 选择素材存储

在服务端先创建私有桶及所需的公开桶，给应用专用凭证授予对应桶的对象读写权限。给私有桶配置应用域名所需的浏览器 CORS，允许直传 PUT 和读取 GET/HEAD。

| 选项 | 设置 |
| --- | --- |
| 本机对象存储 | 先在自有服务器启动一个可持久化到本机磁盘的 S3 兼容服务。填服务根地址、区域、凭证和桶名。 |
| Cloudflare R2 | 填 Cloudflare 账号编号、R2 凭证和桶名。 |
| Amazon S3 | 填 AWS 区域、访问凭证和桶名。标准 AWS S3 端点可留空。兼容服务应填服务根地址。 |

本机存储的签名 URL 必须能被浏览器和应用读取。启用自动发布时，Postiz 也必须能下载这些签名 URL。使用兼容服务时应从浏览器实际上传一个测试文件，并以同样的部署网络验证 Postiz 取图。更换已有存储时先复制对象并保留键名，再切换配置。

## 3. 社媒账号与 Postiz

在工作台添加账号并填写规格、默认语言、平台用户名。在自己的 Postiz 实例授权相同频道，从开发者设置取得密钥并填写到 **系统配置 → Postiz**。

- Postiz Cloud 的 Public API 地址是 `https://api.postiz.com/public/v1`。
- 自托管的地址由部署的入口决定。通过前端反代的安装常见路径为 `/api/public/v1`。使用实际能返回频道列表的 Public API 地址。
- 保存后测试连接，再到 **平台连接** 核对账号。读到频道表示密钥能访问 Postiz，目标平台发布权限需在授权完成后另行验收。
- 创建并审核稿件。在 **发布中心** 验收导出、定时、立即发布和状态回查。Postiz 调度结果、平台已公开和 TikTok 收件匣是不同状态。
- 在 **运营分析** 选择账号或已核实公开的单帖。应用读取 Postiz 账号和单帖 API，平台未提供指标时页面显示暂无数据。

[Postiz API 接入](https://docs.postiz.com/public-api/introduction) · [发布 API](https://docs.postiz.com/public-api/posts/create) · [平台指标](https://docs.postiz.com/public-api/analytics/platform) · [单帖指标](https://docs.postiz.com/public-api/analytics/post)

## 4. AI 接口与可选设置

输入 OpenAI 兼容 API 地址与凭证、文案模型、视觉模型和生图模型。高级设置支持给生图使用独立服务。跳过 AI 后可继续使用手动稿件与已配置的存储和发布功能。按需到品牌和成员页面设置标识、颜色、联系入口与成员权限。

### 参考链接会经过第三方阅读服务

图文创作里的「参考链接」目前只接受小红书的笔记或主页链接。读取时，应用服务器会把运营填写的**这个网址**交给公开阅读服务 `r.jina.ai`（请求 `https://r.jina.ai/<网址>`），由它取回页面正文和图片地址；配图再由应用服务器直接从小红书的图片域名下载。发给 `r.jina.ai` 的只有这个网址，不带密钥、工作区资料或账号信息，但对方能看到网址本身和服务器的出口 IP。取回的正文和拼好的配图随后会交给你配置的视觉模型提炼规律。不希望网址经过第三方时不要使用这个功能，改为手动上传参考图。

### 可选环境变量

都不是必填，写在 `apps/web/.env.local` 或部署环境里（`BUILD_CPUS` 是构建时读取）。

| 变量 | 作用 |
| --- | --- |
| `RENDER_CONCURRENCY` | 后台同时处理几个图文生成任务，只能是 1 或 2，默认 2。内存紧张的机器设成 1。 |
| `VIDEO_PROFILE` | 设为任意非空值时，在服务端日志里记录每条 ffmpeg/ffprobe 命令和字幕叠加的耗时，用来排查合成慢。只打印输出文件名，不打印签名地址。 |
| `APP_DISABLE_BACKGROUND_WORKERS` | 设为 `true` 时不启动任何后台任务（素材打标、图文生成、视频合成、Postiz 状态同步、本机账号维护）。给只读的验收或演示副本用，避免它领取真实任务。 |
| `APP_VERSION`、`GIT_SHA` | 只出现在 `/api/health` 的 `version` 和 `commit` 字段里，方便核对线上跑的是哪一版；默认分别是 `dev` 和 `local`。Dockerfile 支持 `--build-arg GIT_SHA=...`。 |
| `BUILD_CPUS` | 设为 `1` 时 `next build` 只用一个工作进程，小内存机器构建不容易被系统杀掉，代价是构建更慢。Dockerfile 默认已设为 1。 |

### 原生帖子同步（可选，实验性）

`apps/web/ops/native-sync.cjs` 和 `scripts/native-posts-reader.cjs` 用来回读各平台账号上实际公开的帖子（Facebook、Instagram、Threads、TikTok、YouTube、X），和本站登记的发布记录对账。不启用也不影响创作和发布，只是看板上的这一块会一直显示「等待首次账号同步，当前显示发布服务与本站登记结果。」

启用前请了解它的做法：

- `native-posts-reader.cjs` 必须在 **Postiz 容器内**运行。它不走 Postiz 的公共 API，而是用 Postiz 自带的 Prisma 直接读 Postiz 数据库里的频道授权，再拿这些授权去调各平台接口；YouTube 授权快过期时还会续期并写回 Postiz 数据库。Postiz 升级改了表结构时它可能失效。
- 它依赖 `@prisma/client` 和 `twitter-api-v2`，这两个包不在本项目的依赖里，由 Postiz 镜像提供。
- 三步用管道串起来：应用容器里 `node ops/native-sync.cjs prepare` 输出待读频道 → Postiz 容器里 `node native-posts-reader.cjs` 从标准输入读入、输出各频道帖子 → 应用容器里 `node ops/native-sync.cjs ingest` 从标准输入读入并写库。
- 应用一侧读取的环境变量：`DEFAULT_TENANT_SLUG`，以及 `NEXT_PUBLIC_SUPABASE_URL` 加 `SUPABASE_SERVICE_ROLE_KEY`，或本机数据库模式的 `LOCAL_DATABASE_REST_URL` 加 `LOCAL_DATABASE_REST_TOKEN`。
- Postiz 一侧读取的环境变量：`X_API_KEY`、`X_API_SECRET`（读 X）、`YOUTUBE_CLIENT_ID`、`YOUTUBE_CLIENT_SECRET`（续期 YouTube 授权），以及 Postiz 自己的数据库连接。这些通常已经在 Postiz 容器的环境里。
- 仓库不带调度脚本。需要定时同步时，自己用 cron 之类按上面的顺序串起来；`prepare` 在距上次尝试不足 5 分钟且没有新的同步请求时会输出跳过标记。

### 本机 PostgreSQL 的脚本

只在选了「本机 PostgreSQL（实验性）」时用得到。都假设数据库跑在 Docker 容器里，并能在宿主机执行 `docker exec`；容器名和库名默认是 `workbench-database` 和 `workbench`，可用 `LOCAL_POSTGRES_CONTAINER`、`LOCAL_POSTGRES_DATABASE` 覆盖。

| 文件 | 用途和前提 |
| --- | --- |
| `config/local-postgres.compose.yml` | 启动 PostgreSQL（带 pgvector）和 PostgREST，不映射宿主端口，应用通过名为 `workbench-database` 的内部网络访问。启动前要提供 `LOCAL_POSTGRES_PASSWORD`、`LOCAL_REST_DATABASE_URL`、`LOCAL_REST_JWT_SECRET`。 |
| `config/local-database.env.example` | 应用一侧在本机数据库模式下需要的环境变量清单，只有键名。 |
| `scripts/local-database-bootstrap.sql` | 在空库里建立 `service_role`、`anon`、`authenticated`、`workbench_rest`、`workbench_auth` 这几个角色，不含密码。恢复脚本会自动先执行它。 |
| `scripts/local-database-roles.sql` | 迁移应用完之后执行，给上述角色授予运行所需的最小权限。前提是 `public`、`extensions`、`auth`、`local_auth` 这些 schema 和其中的表已经存在；登录角色的密码要另行设置。 |
| `scripts/apply-local-migrations.sh` | 在仓库根运行，按文件名顺序把 `supabase/migrations/` 应用到容器里的库。已应用的版本记在 `supabase_migrations.schema_migrations`，这张表不存在时脚本会先建；每个迁移和它的版本记录在同一事务里提交，可以重复运行。 |
| `scripts/backup-local-postgres.sh` | 用 `pg_dump` 导出自定义格式的备份，校验能被 `pg_restore` 读出后才落盘，并清理本工具两周前的旧备份。默认写到仓库下的 `backups/local-postgres/`（已被 git 忽略），可用 `LOCAL_POSTGRES_BACKUP_DIR` 指定别的绝对路径。 |
| `scripts/restore-local-postgres.sh <备份文件>` | 只恢复到空库：目标库里已有任何表就拒绝执行，不提供覆盖。会先执行 `local-database-bootstrap.sql` 建角色，再在单个事务里恢复，失败整体回滚。 |

## 界面语言

侧栏底部和登录页可以切换简体中文、繁體中文、English、日本語，选择保存在浏览器里。界面语言不影响成品和正文的语言，后者由账号的默认语言决定。译文的维护方式见 [I18N.md](I18N.md)。

## 已知限制

- 排期、看板和统计默认按 `Asia/Tokyo` 划分自然日。可在 `.env.local` 里用 `NEXT_PUBLIC_APP_TIMEZONE` 改成其他 IANA 时区（如 `America/New_York`，夏令时按当天实际偏移计算）；时区名写错时回落到默认值。这是部署级设置，所有工作区共用，不能按工作区分别设置；修改后需重新构建。
- 素材的「区域」是自由文本，由自动打标或运营手填；筛选项取自本工作区已有的值。
- 个别数据库列沿用历史名称（如 `asset_material.ai_is_travel_asset`，含义是「能否作为品牌内容素材」），不影响使用。
- 初始数据（配置项名称、文案栏目、内置版式）以简体中文写入数据库，界面按词典显示译文；运营自己改过的文字不会被翻译。
- 每日排期每个平台默认几条，可用环境变量 `OPERATION_PLAN_DAILY_QUOTA` 设置，值为 JSON，如 `{"instagram":3,"tiktok":2}`：键是平台（`facebook`、`instagram`、`threads`、`x`、`youtube`、`tiktok`、`xiaohongshu`），值是每天条数（0–50 的整数），没写到或写 0 的平台不排；留空或写错时沿用内置模板（见 `apps/web/lib/operation-plan.ts`）。语言轮换和默认发布时刻仍是内置的，建好当天计划后可以逐条调整。
- 数据库里保留了几个不再使用的历史列（如 `content_item.product_id`），不影响使用。
- 尚未在全新的云端 Supabase 项目和 Postiz 测试账号上完成端到端验收；数据库迁移和工作区初始化已在空的 PostgreSQL 16 上验证。
