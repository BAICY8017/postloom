<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
    <img src="docs/assets/wordmark.svg" width="300" alt="Postloom">
  </picture>
</p>
<p align="center"><b>一句话进去，各平台、各语言的成品出来。</b><br>
Postloom（织帖）是自托管的多平台社媒内容工作台：选题、制作、审核、排期、发布和数据在同一处完成。</p>
<p align="center"><a href="README.md">English</a> · <a href="docs/GENERAL_SETUP.md">安装</a> · <a href="docs/BRAND.md">品牌</a> · AGPL-3.0</p>

<p align="center"><img src="docs/assets/screenshot-dashboard.png" width="820" alt="Postloom 总看板"></p>

从一条创意或已有稿件开始，制作各平台尺寸的图文、短视频和多语言正文；在同一个工作台审核成品、
查看排期、下载素材包，并通过你自己的 [Postiz](https://postiz.com) 自动发布和查看运营数据。

## 功能

- **选题与排期**：选题池、每日任务和日历，制作与发布共用一张清单。
- **图文与短视频**：版式由程序渲染（Satori + sharp + ffmpeg）。图上的文字、标志和二维码都由程序叠加，不让图片模型画。
- **素材库**：上传、打标、复用自己的图片和视频；对象存储支持 Cloudflare R2、Amazon S3 或任意 S3 兼容服务。
- **按账号和语言生成正文**：使用任意 OpenAI 兼容接口；不配 AI 也能手动建稿。
- **通过 Postiz 发布和统计**：立即发布、定时、状态回查、账号与单帖指标。界面区分「Postiz 已接收」「平台已公开」「已送 TikTok 收件匣」。
- **工作区、角色与操作记录**：每条服务端查询都按工作区隔离。
- **界面语言**：简体中文、繁體中文、English、日本語。

## 快速开始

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

这是首个公开版本，由一个团队的内部工具通用化而来。已知不足：

- 还没有在全新的云端 Supabase 项目和 Postiz 测试账号上做过完整的端到端验收。数据库结构已在空的本机 PostgreSQL 16 上验证可以应用。
- 本机 PostgreSQL 模式（PostgREST + 内置账号，`config/local-postgres.compose.yml`）是实验性的，没有一键安装。
- 英文、日文和繁体中文界面为机器翻译，只做了部分校对。源文案是简体中文，改进译文见 [docs/I18N.md](docs/I18N.md)。
- 代码注释和提交记录是中文。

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
