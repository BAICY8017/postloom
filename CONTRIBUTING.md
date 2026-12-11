# コントリビューションについて

Issue や変更の提案を歓迎します。作業を始める前に、まず [AGENTS.md](AGENTS.md) をお読みください。そこに書かれた厳守ルールは、すべてのコントリビューションに適用されます（サーバー側のクエリに `tenant_id` を明示する、キーを書き込んだり出力したりしない、マイグレーションは追加のみで変更しない、AI は共通のチャネルを通す、デフォルトのブランドや特定の業種でしか成り立たないロジックを追加しない、など）。インストール方法は [docs/GENERAL_SETUP.md](docs/GENERAL_SETUP.md) を参照してください。

## コミット前に

```sh
cd apps/web
npm ci
npm run build
npm run typecheck      # 初回チェックアウト時は先に build して .next/types を生成する

cd ../..               # 以下はリポジトリのルートで実行する
for f in scripts/verify-*.cjs; do node "$f" || break; done   # オフライン回帰テスト。データベースも認証情報も不要
node scripts/i18n-extract.cjs --check                          # 画面の文言すべてに訳文があることを確認する
```

- 画面の文言を変更した場合：リポジトリのルートで `node scripts/i18n-extract.cjs` を実行し、`apps/web/public/i18n/*.json` に新しい項目を追加してください。[docs/I18N.md](docs/I18N.md) を参照してください。
- データベースを変更した場合：`supabase/migrations/YYYYMMDDHHMMSS_slug.sql` を新しく追加してください。公開済みのマイグレーションは変更しないでください。
- 既存のコードコメントは中国語です（このツールは中国語のコードベースから生まれました）。新しいコミットメッセージと新しいドキュメントは日本語または英語で書き、「なぜ」を説明してください。コードの内容をなぞる必要はありません。
- セキュリティ上の問題は公開の issue にしないでください。[SECURITY.md](SECURITY.md) を参照してください。

## ライセンス

本プロジェクトは [AGPL-3.0](LICENSE) で公開されています。コントリビューションを提出した時点で、ご自身のコントリビューションが同じライセンスで提供されることに同意し、その内容を提出する権利を有していることを確認したものとみなします。

---

## English summary

Read [AGENTS.md](AGENTS.md) first; its hard rules apply to every contribution. Before opening a pull request, run `npm run build` and `npm run typecheck` in `apps/web`, then from the repository root run every `scripts/verify-*.cjs` and `node scripts/i18n-extract.cjs --check`. If you change UI text, add the new entries to `apps/web/public/i18n/*.json` (see [docs/I18N.md](docs/I18N.md)). Existing code comments are in Chinese; write new commit messages and documentation in Japanese or English, explaining why. Never edit a published migration; add a new one. Report security issues privately as described in [SECURITY.md](SECURITY.md). Contributions are licensed under AGPL-3.0, the same license as the project.
