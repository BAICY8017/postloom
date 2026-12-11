<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
    <img src="docs/assets/wordmark.svg" width="300" alt="Postloom">
  </picture>
</p>
<p align="center"><b>One idea in. Every platform, every language out.</b><br>
A self-hosted workbench for planning, producing, reviewing and publishing multi-platform social content.</p>
<p align="center"><a href="README.md">日本語</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="docs/GENERAL_SETUP.md">Setup (Japanese)</a> · <a href="docs/BRAND.md">Brand</a> · AGPL-3.0</p>

<p align="center"><img src="docs/assets/screens/en-dashboard.png" width="860" alt="Postloom dashboard"></p>

## What Postloom is

Social media teams repeat the same routine every day: find a topic, design images, cut a video,
resize for each platform, rewrite the caption for each language, post platform by platform, then
go back to each platform to read the numbers. Postloom puts that whole line into one workbench:

> **One idea or an existing draft → platform-sized image sets and short video → captions per account and language → review → schedule → publish → read back the results**

It is self-hosted: code, database, media, platform authorisations and AI keys stay on your own
servers and accounts. Publishing and analytics go through your own [Postiz](https://postiz.com)
instance, AI is any OpenAI-compatible endpoint, and you can run it with no AI at all.

## Who it is for

- **Agencies and social media service teams** – one deployment, many workspaces; each client's accounts, media, brand, layouts and members are isolated from the others.
- **Companies with several brands or markets** – the same piece of content goes to accounts on several platforms and in several languages, each with its own positioning and tone.
- **Teams that want to own their data** – no third-party content platform holds your media or authorisations.

## Built from real operations

Postloom was not designed on a blank page as a demo. It grew out of an internal system used in
production every day, where the operations teams of several companies share one deployment and
each run accounts on multiple platforms in multiple languages. The public release strips the
company-specific parts and keeps what is general.

Figures from one of those workspaces, **Special Travel**, a bespoke Japan travel planner (as of December 2026, shown with permission):

| | |
| --- | --- |
| Pieces of content produced | **724** |
| Posts actually public | **691** (Threads 140, Facebook 138, Instagram 134, X 105, YouTube 103, TikTok 59, Xiaohongshu 12) |
| Platforms in operation | **7** |

These are the dashboard's own counts of posts that are actually public on the platform; accepted or queued jobs are not included.

<p align="center"><img src="docs/assets/real-dashboard.jpg" width="760" alt="Dashboard in production (Special Travel)"><br><sub>The dashboard in production (internal build, shown in Chinese)</sub></p>

<p align="center"><img src="docs/assets/real-posts.jpg" alt="Posts published through Postloom"><br><sub>Posts actually published from this workspace (© Special Travel)</sub></p>

Much of the design comes straight from problems met in daily work:

- **"Accepted" is not "public".** The UI counts "accepted by Postiz", "actually public on the platform" and "delivered to the TikTok inbox, waiting for the phone" separately, so a queued job never looks finished.
- **Image models do not draw the text.** Headlines, prices, logos and QR codes are typeset and composited by code: no misspellings, no garbled glyphs, no wrong numbers.
- **Plan the day before producing.** How many posts per platform, in which language and at what time is settled first; production, publishing and delivery share that one list, and results follow the platform's real state.
- **One piece of content, written separately for each account.** Each account has its own positioning and tone, so accounts on the same platform do not post identical captions and get flagged as duplicates.
- **Media states its origin.** Own footage, licensed material and AI-generated images are recorded separately, and selection prefers owned and licensed media.

## Features

| Stage | What you get |
| --- | --- |
| **Topics** | A topic pool: let AI propose topics from account positioning and recent news, or jot down your own; topics already used are marked |
| **Schedule** | Daily plan and calendar by platform, language and time, with a configurable daily quota per platform |
| **Image sets** | Carousels, single posters and stories. Layouts are data, not code, and take effect immediately; brand, comparison, field-report and checklist layouts are built in and can be copied and changed |
| **Short video** | Vertical videos assembled from your own material with subtitles, music and an end card; finished videos can also be uploaded straight into the publishing flow |
| **Captions** | Generated per account and language with hashtags, length limits and a contact line, or written entirely by hand |
| **Material library** | Images, video and PDF (split into pages); AI tagging, filters by subject and region, duplicate check, licence notes |
| **Brand** | Per-workspace name, colour, logo, QR code, contact details and video end card |
| **Publishing** | Publish now or on schedule, failure reasons, links back to the original post; for platforms without API publishing, export a material pack, post by hand and register the post |
| **Analytics** | Account overview and per-post performance to find the topics worth repeating |
| **Team** | Admin and operator roles, member invitations, audit log |
| **AI routing** | Tagging, drafting, captions, translation and image generation can each use a different model and provider |

Built-in platform specs: Xiaohongshu, Instagram (carousel / story), TikTok, Threads, Facebook, X and
YouTube. Sizes, image counts, caption and hashtag limits are editable in the UI, and you can add platforms.

## Why Postloom

- **The whole line, not another scheduler.** Topic to finished asset to publishing to results in one place, instead of hopping between a design tool, a video editor, spreadsheets and each platform's back office.
- **Multi-workspace.** One deployment serves several companies or brands; every server-side query is scoped to the workspace.
- **Multilingual by design.** Content is produced separately in Japanese, English and Chinese (Simplified and Traditional), and the interface itself ships in those languages with Japanese as the default.
- **Predictable output.** Layouts are rendered by code (Satori + sharp + ffmpeg): the same input gives the same result and text is always sharp and correct.
- **No vendor lock-in.** AI through any OpenAI-compatible endpoint, storage on Cloudflare R2, Amazon S3 or any S3-compatible service, publishing through open-source Postiz.
- **Your data stays yours.** Keys are stored encrypted, media sits in a private bucket, and nothing passes through us.
- **Guarded by regressions.** The repository carries 40+ offline regression scripts covering permissions, tenant isolation, typesetting, publish states and time zones; CI builds, type-checks and applies the migrations to an empty database on every push.

## Sample output

<p align="center"><img src="docs/assets/samples.jpg" alt="Images rendered by Postloom in Japanese, English, Simplified and Traditional Chinese"></p>

These four images were rendered by Postloom's own pipeline with built-in layouts (background photos from Unsplash, see [credits](docs/assets/CREDITS.md)).
All text is typeset by code, so line breaking and spacing hold up in every language. Sixteen layout styles are built in.

## Screens

<table>
<tr><td width="50%"><img src="docs/assets/screens/en-today.png" alt="Today: what needs doing now"><br><sub><b>Today: what needs doing now</b></sub></td><td width="50%"><img src="docs/assets/screens/en-schedule.png" alt="Daily tasks and schedule"><br><sub><b>Daily tasks and schedule</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/en-compose.png" alt="Manual post: pick accounts, language and images"><br><sub><b>Manual post: pick accounts, language and images</b></sub></td><td width="50%"><img src="docs/assets/screens/en-templates.png" alt="Layout templates: pages are data"><br><sub><b>Layout templates: pages are data</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/en-platforms.png" alt="Platform specs: sizes, counts and limits"><br><sub><b>Platform specs: sizes, counts and limits</b></sub></td><td width="50%"><img src="docs/assets/screens/en-materials.png" alt="Material library: tags, filters, licence notes"><br><sub><b>Material library: tags, filters, licence notes</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/en-publish.png" alt="Publishing: check results by state and platform"><br><sub><b>Publishing: check results by state and platform</b></sub></td><td width="50%"><img src="docs/assets/screens/en-ai-routing.png" alt="AI routing: a model per step"><br><sub><b>AI routing: a model per step</b></sub></td></tr>
</table>

The interface language can be switched on the sign-in page and in the sidebar: 日本語 (default), English, 简体中文, 繁體中文.

## How it works

```
Topic pool ─→ Daily plan ─→ Produce (images / video / captions) ─→ Review ─→ Publishing ─→ Analytics
                  │                 │                                           │
                  │       Materials · Layouts · Brand                Postiz (your own instance)
                  └───────────── one list, driven by the platform's real results ─────────────┘
```

Stack: Next.js 15, Supabase (PostgreSQL + auth), S3-compatible object storage, Satori + sharp + ffmpeg
rendering, an OpenAI-compatible gateway, Postiz.

## Quick start

### Try it with Docker (easiest)

With Docker alone you get the database, object storage and the app running together. No Supabase or Postiz account needed.

```sh
git clone https://github.com/furuwa-dev/postloom.git && cd postloom
sh scripts/quickstart.sh
```

The first run builds the image and takes a few minutes. Then open `http://localhost:3000` and sign in with `ADMIN_EMAIL` /
`ADMIN_PASSWORD` from `.env.quickstart`. Stop with `sh scripts/quickstart.sh down` (data is kept).
This setup is meant for trying Postloom locally. Add Postiz for publishing and analytics, and an AI key for generating text and
images, under **System settings** after signing in. Use Chrome, Edge or Firefox (Safari drops the session cookie without HTTPS).

### Run on Supabase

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

See [Releases](https://github.com/furuwa-dev/postloom/releases) for the current version. The public
release has only just been generalised from the internal system, so please note:

- The public release has not yet had a recorded end-to-end run against a fresh hosted Supabase project and a Postiz test account. The schema is verified by applying it to an empty PostgreSQL 16.
- The Docker quick start (PostgreSQL + PostgREST + built-in accounts) is checked in CI up to start, sign-in and upload. It is meant for trying things out and has no production track record yet.
- English and Japanese interface text is machine-translated with one review pass; Traditional Chinese is tool-converted. Source strings are Simplified Chinese; see [docs/I18N.md](docs/I18N.md) to improve a translation.
- Documentation is written in Japanese; code comments are in Chinese.

Questions and bugs: [Issues](https://github.com/furuwa-dev/postloom/issues). Security: [SECURITY.md](SECURITY.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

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
