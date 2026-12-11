<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
    <img src="docs/assets/wordmark.svg" width="300" alt="Postloom">
  </picture>
</p>
<p align="center"><b>一句话进去，各平台、各语言的成品出来。</b><br>
Postloom（织帖）是自托管的多平台社媒内容工作台：选题、制作、审核、排期、发布和数据在同一处完成。</p>
<p align="center"><a href="README.md">日本語</a> · <a href="README.en.md">English</a> · <a href="docs/GENERAL_SETUP.md">安装（日文）</a> · <a href="docs/BRAND.md">品牌</a> · AGPL-3.0</p>

<p align="center"><img src="docs/assets/screens/zh-dashboard.png" width="860" alt="Postloom 总看板"></p>

## Postloom 是什么

做社媒运营的团队，每天重复同一套动作：想选题、做图、剪视频、给每个平台改尺寸、给每种语言改文案、
一个个平台去发、再回头一个个平台看数据。Postloom 把这条流水线放进同一个工作台：

> **一条创意或一份已有稿件 → 各平台尺寸的图文和短视频 → 各账号、各语言的正文 → 审核 → 排期 → 发布 → 数据回读**

它是自托管的：代码、数据库、素材、平台授权和 AI 密钥都在你自己的服务器和账号里。
发布和数据读取通过你自己的 [Postiz](https://postiz.com) 完成，AI 用任意 OpenAI 兼容接口，也可以完全不接 AI。

## 适合谁

- **代运营团队和机构**：一套部署里开多个工作区，每家客户各自的账号、素材、品牌、版式和成员互相隔离。
- **多品牌、多市场的公司**：同一条内容要发到多个平台、多种语言的账号，各账号的定位和语气不同。
- **想把数据留在自己手里的团队**：不依赖第三方内容平台保存素材和授权。

## 来自真实运营

Postloom 不是从空白设计出来的演示项目。它源自一套每天在生产环境里使用的内部系统：
多家公司的运营团队在同一套部署上，各自同时运营多个平台、多种语言的社媒账号。公开版把其中与具体公司有关的内容去掉，保留了通用的部分。

其中一个工作区、做日本定制旅行的 **Special Travel** 的实际数据（截至 2026 年 12 月，经授权展示）：

| | |
| --- | --- |
| 制作的内容 | **724 篇** |
| 实际公开的帖子 | **691 条**（Threads 140、Facebook 138、Instagram 134、X 105、YouTube 103、TikTok 59、小红书 12） |
| 在运营的平台 | **7 个** |

数字是 Postloom 总看板统计的「平台上实际公开」的条数，不含已接收或排队中的任务。

<p align="center"><img src="docs/assets/real-dashboard.jpg" width="760" alt="运营中的总看板（Special Travel）"><br><sub>运营中的总看板（内部版本的界面）</sub></p>

<p align="center"><img src="docs/assets/real-posts.jpg" alt="通过 Postloom 发布的帖子"><br><sub>这个工作区实际发布的帖子示例（英文、繁体中文；左边三张由 Postloom 渲染。© Special Travel）</sub></p>

很多设计直接来自日常运营里踩过的坑：

- **「已接收」不等于「已公开」**。界面把「Postiz 已接收」「平台上实际公开」「已送 TikTok 收件匣、等手机发布」分开统计，不会把排队中的任务算成完成。
- **图上的字不交给图片模型**。标题、价格、标志、二维码全部由程序排版叠加，不会出现错字、乱码或画错的编号。
- **每天先排任务再制作**。每个平台每天发几条、用什么语言、几点发，先定下来；制作、发布、交付共用这一张清单，结果以平台真实状态为准。
- **同一条内容，各号各写**。每个账号有自己的定位和语气，避免同平台多个账号发出一模一样的文案被判重复搬运。
- **素材先讲来源**。自有实拍、已获授权、AI 生成分开登记，选图时优先自有和授权素材。

## 能做什么

| 环节 | 功能 |
| --- | --- |
| **选题** | 选题池：让 AI 按账号定位、近期热点给出选题，或自己随手记；写过的会标出来，避免重复 |
| **排期** | 每日任务与日历：按平台、语言、时刻排好当天要发的内容，可配置每个平台的每日条数 |
| **图文** | 多页图文、单图海报、Story：版式是数据不是代码，改完立即生效；内置品牌宣传、对比、实况、清单等版式，可复制修改 |
| **短视频** | 用自己的素材自动编排成竖屏短视频，带字幕、配乐、封底；也可上传成片直接走发布流程 |
| **正文** | 按账号和语言分别生成，带标签、字数上限和联系引导；也可以完全手写 |
| **素材库** | 图片、视频、PDF（自动拆页）；AI 打标、按主题和地区筛选、查重、授权记录 |
| **品牌** | 每个工作区自己的名称、主色、标志、二维码、联系方式和视频封底 |
| **发布** | 立即发、定时发、失败原因、原帖链接回查；小红书等不支持接口发布的平台导出素材包手动发，再登记原帖 |
| **数据** | 账号概览和单帖表现，找出值得继续做的主题 |
| **团队** | 管理员与运营人员两种角色、成员邀请、操作记录 |
| **AI 分工** | 打标、起草、正文、翻译、出图等环节可各用不同的模型和服务商 |

内置平台规格：小红书、Instagram（轮播 / Story）、TikTok、Threads、Facebook、X、YouTube；尺寸、张数、字数、标签上限都可以在界面里改，也可以自己加平台。

## 优势

- **一条龙，不是又一个排期工具**。从选题到成品到发布到数据在同一处，不用在做图软件、剪辑软件、表格和各平台后台之间来回倒。
- **多工作区**。一套部署服务多家公司或多个品牌，每条服务端查询都按工作区隔离。
- **多语言是一等公民**。内容可以按日文、英文、简体中文、繁体中文分别产出；界面本身也有这几种语言，默认日文。
- **成品稳定可控**。版式由程序渲染（Satori + sharp + ffmpeg），同样的输入得到同样的结果，文字永远清晰正确。
- **不绑定任何厂商**。AI 走 OpenAI 兼容接口，存储用 Cloudflare R2、Amazon S3 或任意 S3 兼容服务，发布走开源的 Postiz。
- **数据在自己手里**。密钥加密存库，素材放私有桶，没有任何数据经过我们。
- **有回归保护**。仓库带 40 多个离线回归脚本，覆盖权限、租户隔离、排版、发布状态、时区等；每次提交在 CI 里构建、类型检查并在空库上应用迁移。

## 成品样例

<p align="center"><img src="docs/assets/samples.jpg" alt="Postloom 渲染的图片样例（日文、英文、简体中文、繁体中文）"></p>

这四张图由 Postloom 自己的渲染管线用内置版式实际输出（背景照片来自 Unsplash，见[署名](docs/assets/CREDITS.md)）。
文字全部由程序排版，换语言也不会出现断行错乱或字距问题。内置 16 种版式风格。

## 界面

<table>
<tr><td width="50%"><img src="docs/assets/screens/zh-today.png" alt="今日工作台：今天要做什么"><br><sub><b>今日工作台：今天要做什么</b></sub></td><td width="50%"><img src="docs/assets/screens/zh-schedule.png" alt="每日任务与排期"><br><sub><b>每日任务与排期</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/zh-compose.png" alt="手动图文：选账号、语言和图片"><br><sub><b>手动图文：选账号、语言和图片</b></sub></td><td width="50%"><img src="docs/assets/screens/zh-templates.png" alt="版式模板：每页是数据，可复制修改"><br><sub><b>版式模板：每页是数据，可复制修改</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/zh-platforms.png" alt="平台规格：尺寸、张数、字数上限"><br><sub><b>平台规格：尺寸、张数、字数上限</b></sub></td><td width="50%"><img src="docs/assets/screens/zh-materials.png" alt="素材库：打标、筛选、授权记录"><br><sub><b>素材库：打标、筛选、授权记录</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/zh-publish.png" alt="发布中心：按状态和平台核对结果"><br><sub><b>发布中心：按状态和平台核对结果</b></sub></td><td width="50%"><img src="docs/assets/screens/zh-ai-routing.png" alt="AI 模型分工：每个环节单独选模型"><br><sub><b>AI 模型分工：每个环节单独选模型</b></sub></td></tr>
</table>

界面语言可在登录页和侧栏切换：日本語（默认）、English、简体中文、繁體中文。

## 工作方式

```
选题池 ─→ 每日任务 ─→ 制作（图文 / 视频 / 正文）─→ 审核 ─→ 发布中心 ─→ 运营数据
              │              │                              │
              │        素材库 · 版式 · 品牌            Postiz（你自己的实例）
              └──────────── 同一张清单，以平台真实结果为准 ────────────┘
```

技术栈：Next.js 15、Supabase（PostgreSQL + 认证）、S3 兼容对象存储、Satori + sharp + ffmpeg 渲染、OpenAI 兼容网关、Postiz。

## 快速开始

### 用 Docker 试用（最简单）

只要有 Docker，就能把数据库、对象存储和应用一起跑起来，不需要 Supabase 或 Postiz 账号。

```sh
git clone https://github.com/furuwa-dev/postloom.git && cd postloom
sh scripts/quickstart.sh
```

第一次要构建镜像，需要几分钟。启动后打开 `http://localhost:3000`，用 `.env.quickstart` 里的
`ADMIN_EMAIL` / `ADMIN_PASSWORD` 登录。停止用 `sh scripts/quickstart.sh down`（数据会保留）。
这套配置用于本机试用。发布和数据需要接 Postiz，生成文案和图片需要 AI 密钥，都在登录后的**系统配置**里添加。
浏览器请用 Chrome、Edge 或 Firefox（Safari 在非 HTTPS 下不保存登录状态）。

### 用 Supabase 部署

需要 Node.js 22、ffmpeg、Poppler、一个 Supabase 项目和一个 S3 兼容存储桶。

```sh
# 1. 把 supabase/migrations/ 应用到空的 Supabase 项目，在 Authentication 里创建用户，
#    再创建工作区和首位管理员：
psql "$DIRECT_URL" -X -v workspace_slug=workspace -v workspace_name='我的内容工作台' \
  -v admin_user_id='<用户 UUID>' -f scripts/bootstrap-workspace.sql

# 2. 在浏览器里保存连接（写入私密的 apps/web/.env.local）
cd apps/web && npm ci && npm run setup     # 打开 http://127.0.0.1:3000/setup/database

# 3. 启动
npm run dev
```

用管理员邮箱登录，打开 **系统配置**，五步向导依次处理数据库、素材存储、社媒账号、Postiz 和 AI。
完整说明见 [docs/GENERAL_SETUP.md](docs/GENERAL_SETUP.md)。

## 当前状态

当前版本见 [Releases](https://github.com/furuwa-dev/postloom/releases)。公开版刚从内部系统通用化出来，以下几点请知悉：

- 公开版还没有在全新的云端 Supabase 项目和 Postiz 测试账号上做过完整的端到端验收。数据库结构已在空的 PostgreSQL 16 上验证可以应用。
- Docker 一键启动（PostgreSQL + PostgREST + 内置账号）在 CI 里验证到启动、登录和上传为止。它用于试用，还没有生产环境的使用记录。
- 英文、日文界面为机器翻译并经过一轮校对，繁体中文由工具转换。源文案是简体中文，改进译文见 [docs/I18N.md](docs/I18N.md)。
- 文档以日文撰写，代码注释是中文。

遇到问题请提 [Issue](https://github.com/furuwa-dev/postloom/issues)；安全问题见 [SECURITY.md](SECURITY.md)；参与贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 开发

```sh
cd apps/web
npm run build && npm run typecheck          # 都必须通过
node ../../scripts/verify-<名称>.cjs        # 离线回归
node ../../scripts/i18n-extract.cjs --check # 每条界面文案都有译文
```

贡献规则见 [AGENTS.md](AGENTS.md)。

## 许可

[AGPL-3.0](LICENSE)。随附字体按 SIL OFL 再分发，见
[apps/web/assets/fonts/licenses](apps/web/assets/fonts/licenses/README.md)。

Copyright (C) 2026 Postloom contributors。以 GNU Affero General Public License v3.0 发布，见 [LICENSE](LICENSE)。名称与标志的使用见 [docs/BRAND.md](docs/BRAND.md)。
