<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
    <img src="docs/assets/wordmark.svg" width="300" alt="Postloom">
  </picture>
</p>
<p align="center"><b>One idea in. Every platform, every language out.</b><br>
A self-hosted workbench for planning, producing, reviewing and publishing multi-platform social content.</p>
<p align="center"><a href="README.zh-CN.md">简体中文</a> · <a href="docs/GENERAL_SETUP.md">Setup</a> · <a href="docs/BRAND.md">Brand</a> · AGPL-3.0</p>

<p align="center"><img src="docs/assets/screenshot-dashboard.png" width="820" alt="Postloom dashboard"></p>

Start from one idea or an existing draft. Postloom turns it into platform-sized image
sets, short videos and captions in several languages, keeps review and scheduling in one place,
and hands publishing and analytics to your own [Postiz](https://postiz.com) instance.

## What it does

- **Topics and schedule** – a topic pool, a daily plan and a calendar shared by production and publishing.
- **Image sets and short video** – layouts rendered by code (Satori + sharp + ffmpeg). Text, logo and QR codes are composited by the program, never drawn by an image model.
- **Material library** – upload, tag and reuse your own photos and clips; object storage is Cloudflare R2, Amazon S3 or any S3-compatible service.
- **Captions per account and language** – any OpenAI-compatible endpoint; AI is optional and drafts can be written by hand.
- **Publishing and analytics through Postiz** – publish now, schedule, re-check status, and read account and post metrics. The UI separates "accepted by Postiz", "public on the platform" and "delivered to the TikTok inbox".
- **Workspace, roles and audit log** – every server query is scoped to the workspace.
- **Interface languages** – 简体中文, 繁體中文, English, 日本語.

## Quick start

Requirements: Node.js 22, ffmpeg, Poppler, a Supabase project, an S3-compatible bucket.

```sh
# 1. apply supabase/migrations/ to an empty Supabase project, create a user in
#    Supabase Authentication, then create the workspace and its first admin:
psql "$DIRECT_URL" -X -v workspace_slug=workspace -v workspace_name='My workspace' \
  -v admin_user_id='<auth user uuid>' -f scripts/bootstrap-workspace.sql

# 2. save the connection from the browser (writes a private apps/web/.env.local)
cd apps/web && npm ci && npm run setup     # open http://127.0.0.1:3000/setup/database

# 3. run
npm run dev
```

Sign in with the admin e-mail and open **System settings**; a five-step guide covers database,
storage, social accounts, Postiz and AI. Full instructions: [docs/GENERAL_SETUP.md](docs/GENERAL_SETUP.md).

## Status

This is the first public release of a tool that was built for one team and then generalised.
Known gaps:

- No end-to-end run against a fresh hosted Supabase project and a Postiz test account has been recorded yet. The schema is verified by applying it to an empty local PostgreSQL 16.
- Local PostgreSQL mode (PostgREST + built-in accounts, `config/local-postgres.compose.yml`) is experimental and has no one-command install.
- English, Japanese and Traditional Chinese interface text is machine-translated and only partly reviewed. Source strings are Chinese; see [docs/I18N.md](docs/I18N.md) to improve a translation.
- Code comments and commit history are in Chinese.

## Development

```sh
cd apps/web
npm run build && npm run typecheck          # both must pass
node ../../scripts/verify-<name>.cjs        # offline regressions
node ../../scripts/i18n-extract.cjs --check # every UI string has a translation
```

See [AGENTS.md](AGENTS.md) for the rules contributors (human or AI) are expected to follow.

## License

[AGPL-3.0](LICENSE). Bundled fonts are under the SIL Open Font License; see
[apps/web/assets/fonts/licenses](apps/web/assets/fonts/licenses/README.md).

Copyright (C) 2026 Postloom contributors. Released under the GNU Affero General Public License v3.0; see [LICENSE](LICENSE). Name and logo usage: [docs/BRAND.md](docs/BRAND.md).
