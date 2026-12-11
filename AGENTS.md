# AGENTS.md — 给贡献者和编码代理的工作约定

## 项目一句话
Postloom（织帖）：一句话输入 + 参考图 → 各平台成品图、短视频、各语言正文和素材包，经 Postiz 发布并回读数据。Next.js 15 + Supabase + S3 兼容存储 + Satori/sharp/ffmpeg + OpenAI 兼容接口。安装见 `docs/GENERAL_SETUP.md`。

## 命令
```bash
cd apps/web
npm ci
npm run build       # 必过
npm run typecheck   # 必过；首次 checkout 先 build 生成 .next/types
npm run dev         # 本地 :3000

cd ../..            # 以下两条在仓库根执行
node scripts/verify-<名称>.cjs          # 离线回归，不需要数据库或凭证
node scripts/i18n-extract.cjs --check   # 界面文案都有译文
```
提交前 build、typecheck、相关回归和文案检查都要绿。

## 硬规则
1. **每条服务端查询显式 `eq('tenant_id', …)`**（service_role 绕过 RLS）。
2. **不写入、不打印任何密钥或密码。** 密钥只在部署环境和加密列里；文档只写键名。唯一例外是本机安装页 `/setup/database`，它只在回环地址的开发模式下把连接写进 `.env.local`。
3. 迁移放 `supabase/migrations/YYYYMMDDHHMMSS_slug.sql`，forward-only，不改已发布的迁移；新工作区需要的初始数据加到 `public.seed_workspace()`。
4. AI 一律走 `lib/ai/gateway.ts` 的 OpenAI 兼容通道，按 `purpose` 分用途，不引入某一家的专用 SDK。提示词不写死行业，语境来自工作区的品牌资料。
5. 图上的文字、logo、二维码由程序叠加（`lib/render/*`），**不让图片模型画**。
6. 渲染字体只能用 `apps/web/assets/fonts/` 里的静态实例（Satori 不支持可变字体），新增字体要可再分发并登记到 `assets/fonts/licenses/README.md`。
7. Next.js 只升不降，保持在安全补丁线上。
8. 不加入默认品牌、示例客户资料或只对某个行业成立的逻辑。

## 界面文案与多语言
- 源文案是简体中文，直接写在代码里；改完在仓库根运行 `node scripts/i18n-extract.cjs`，再给 `apps/web/public/i18n/*.json` 补上新词条。细节见 `docs/I18N.md`。
- 文案面向运营，说人话，不出现英文代号。带变量的句子用模板字符串写成一整句，不要用 `+` 拼接，译文才能调整语序。

## 风格
- 注释和提交信息用中文，写「为什么」和踩过的坑，不复述代码在做什么。
- 一个功能改完就能单独上线；不要留半成品接口。
