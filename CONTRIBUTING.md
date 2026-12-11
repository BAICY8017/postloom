# 参与贡献

欢迎提交问题和改动。动手之前请先读 [AGENTS.md](AGENTS.md)，里面的硬规则对所有贡献都适用（服务端查询显式带 `tenant_id`、不写入或打印密钥、迁移只增不改、AI 走统一通道、不加入默认品牌或只对某个行业成立的逻辑等）。安装方法见 [docs/GENERAL_SETUP.md](docs/GENERAL_SETUP.md)。

## 提交前

```sh
cd apps/web
npm ci
npm run build
npm run typecheck      # 首次检出先 build，生成 .next/types

cd ../..               # 以下在仓库根执行
for f in scripts/verify-*.cjs; do node "$f" || break; done   # 离线回归，不需要数据库或凭证
node scripts/i18n-extract.cjs --check                          # 界面文案都有译文
```

- 改了界面文案：在仓库根运行 `node scripts/i18n-extract.cjs`，再给 `apps/web/public/i18n/*.json` 补上新词条，见 [docs/I18N.md](docs/I18N.md)。
- 改了数据库：新增一个 `supabase/migrations/YYYYMMDDHHMMSS_slug.sql`，不要修改已发布的迁移。
- 注释和提交信息用中文，写「为什么」，不复述代码。
- 安全问题不要公开提 issue，见 [SECURITY.md](SECURITY.md)。

## 授权

本项目以 [AGPL-3.0](LICENSE) 发布。提交贡献即表示你同意自己的贡献按同一许可证授权，并确认你有权提交这些内容。

---

## English summary

Read [AGENTS.md](AGENTS.md) first; its hard rules apply to every contribution. Before opening a pull request, run `npm run build` and `npm run typecheck` in `apps/web`, then from the repository root run every `scripts/verify-*.cjs` and `node scripts/i18n-extract.cjs --check`. If you change UI text, add the new entries to `apps/web/public/i18n/*.json` (see [docs/I18N.md](docs/I18N.md)). Never edit a published migration; add a new one. Report security issues privately as described in [SECURITY.md](SECURITY.md). Contributions are licensed under AGPL-3.0, the same license as the project.
