<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
    <img src="docs/assets/wordmark.svg" width="300" alt="Postloom">
  </picture>
</p>
<p align="center"><b>ひとことから、すべてのプラットフォームと言語へ。</b><br>
Postloom は、企画・制作・レビュー・予約・公開・分析をひとつにまとめた、セルフホスト型のマルチプラットフォーム SNS コンテンツ制作ワークベンチです。</p>
<p align="center"><a href="README.en.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="docs/GENERAL_SETUP.md">セットアップ</a> · <a href="docs/BRAND.md">ブランド</a> · AGPL-3.0</p>

<p align="center"><img src="docs/assets/screens/ja-dashboard.png" width="860" alt="Postloom ダッシュボード"></p>

## Postloom とは

SNS 運用チームは、毎日同じ作業を繰り返しています。ネタを考え、画像を作り、動画を編集し、プラットフォームごとにサイズを直し、
言語ごとに文章を書き直し、ひとつずつ投稿し、またひとつずつ数字を見に行く。Postloom はこの流れ全体をひとつの作業台にまとめます。

> **ひとつのアイデアまたは既存の原稿 → 各プラットフォームのサイズに合わせた画像セットとショート動画 → アカウント別・言語別の本文 → レビュー → 予約 → 公開 → 結果の取得**

セルフホスト型です。コード、データベース、素材、各プラットフォームの認可情報、AI のキーは、すべて自分のサーバーとアカウントに置かれます。
公開と分析は自分で用意した [Postiz](https://postiz.com) を経由し、AI は OpenAI 互換の任意のエンドポイントを使えます。AI をまったく使わない運用も可能です。

## こんなチームに

- **運用代行チーム・代理店**：ひとつのデプロイに複数のワークスペースを作成でき、クライアントごとのアカウント、素材、ブランド、レイアウト、メンバーは互いに分離されます。
- **複数のブランドや市場を持つ企業**：同じコンテンツを、複数のプラットフォーム・複数の言語のアカウントに、それぞれの位置づけとトーンで届けられます。
- **データを自分たちで持ちたいチーム**：素材や認可情報を外部のコンテンツサービスに預けません。

## 実運用から生まれました

Postloom は、白紙から設計したデモではありません。本番環境で毎日使われている社内システムが元になっています。
そのシステムでは、複数の企業の運用チームがひとつのデプロイを共有し、それぞれが複数のプラットフォーム・複数の言語のアカウントを同時に運用しています。
公開版では特定の企業に依存する部分を取り除き、汎用的な部分を残しました。

そのうちのひとつ、日本旅行のオーダーメイドを手がける **Special Travel** のワークスペースの実績です（2026 年 12 月時点、許諾を得て掲載）。

| | |
| --- | --- |
| 制作したコンテンツ | **724 本** |
| 実際に公開された投稿 | **691 本**（Threads 140、Facebook 138、Instagram 134、X 105、YouTube 103、TikTok 59、小紅書 12） |
| 運用中のプラットフォーム | **7** |

数字は Postloom のダッシュボードが集計した「プラットフォーム上で実際に公開済み」の件数で、受付済みや配信待ちは含みません。

<p align="center"><img src="docs/assets/real-dashboard.jpg" width="760" alt="運用中のダッシュボード（Special Travel）"><br><sub>運用中のダッシュボード（社内版の画面のため中国語表示）</sub></p>

<p align="center"><img src="docs/assets/real-posts.jpg" alt="Postloom を通じて公開された投稿の例"><br><sub>このワークスペースから実際に公開された投稿の例（© Special Travel）</sub></p>

設計の多くは、日々の運用で実際に直面した問題から来ています。

- **「受付済み」は「公開済み」ではありません。** 「Postiz が受付済み」「プラットフォーム上で実際に公開済み」「TikTok の受信箱に配信済みでスマートフォンからの公開待ち」を別々に集計し、待機中のジョブを完了として数えません。
- **画像上の文字を画像生成モデルに描かせません。** 見出し、価格、ロゴ、QR コードはすべてプログラムが組版して合成するため、誤字や文字化け、番号の間違いが起きません。
- **制作の前に、その日の計画を決めます。** プラットフォームごとに何本、どの言語で、何時に出すかを先に決め、制作・公開・納品が同じ一覧を共有します。結果はプラットフォームの実際の状態に基づきます。
- **同じコンテンツでも、アカウントごとに書き分けます。** アカウントごとに位置づけとトーンがあり、同じプラットフォームの複数アカウントが同一の文章を投稿して重複と判定されるのを防ぎます。
- **素材は出どころを明記します。** 自社撮影、許諾済み、AI 生成を分けて記録し、選定時は自社素材と許諾済み素材を優先します。

## 機能

| 工程 | できること |
| --- | --- |
| **ネタ出し** | テーマプール：アカウントの位置づけや最近の話題から AI に提案させるか、自分で書き留める。使用済みのネタには印が付きます |
| **スケジュール** | 日次計画とカレンダー：プラットフォーム・言語・時刻ごとに当日の投稿を並べ、プラットフォームごとの 1 日の本数を設定可能 |
| **画像セット** | カルーセル、1 枚ポスター、ストーリー。レイアウトはコードではなくデータで、変更はすぐ反映されます。ブランド紹介、比較、現地レポート、チェックリストなどを内蔵し、複製して編集できます |
| **ショート動画** | 自分の素材から縦型動画を自動構成（字幕・BGM・エンドカード付き）。完成済みの動画をアップロードしてそのまま公開フローに載せることもできます |
| **本文** | アカウント別・言語別に生成。ハッシュタグ、文字数上限、問い合わせ導線に対応。すべて手書きでも構いません |
| **素材ライブラリ** | 画像、動画、PDF（ページ分割）。AI タグ付け、テーマ・地域での絞り込み、類似チェック、利用許諾の記録 |
| **ブランド** | ワークスペースごとの名称、メインカラー、ロゴ、QR コード、連絡先、動画エンドカード |
| **公開** | 即時公開・予約公開、失敗理由の表示、元投稿リンクの確認。API 公開に対応しないプラットフォームは素材パックを書き出して手動投稿し、元投稿を登録します |
| **分析** | アカウント概要と投稿ごとの成果から、続ける価値のあるテーマを見つけます |
| **チーム** | 管理者と運用担当の 2 つのロール、メンバー招待、操作ログ |
| **AI の割り当て** | タグ付け、下書き、本文、翻訳、画像生成の各工程に、別々のモデルやプロバイダーを指定できます |

内蔵のプラットフォーム仕様：小紅書（RED）、Instagram（カルーセル / ストーリー）、TikTok、Threads、Facebook、X、YouTube。
サイズ、枚数、文字数、ハッシュタグ数の上限は画面から変更でき、プラットフォームの追加も可能です。

## Postloom の強み

- **予約ツールではなく、制作ライン全体。** ネタ出しから成果物、公開、結果までが一か所にあり、デザインツール、動画編集ソフト、表計算、各プラットフォームの管理画面を行き来する必要がありません。
- **マルチワークスペース。** ひとつのデプロイで複数の企業やブランドを運用でき、サーバー側のすべてのクエリはワークスペース単位で分離されます。
- **多言語が前提。** コンテンツは日本語、英語、中国語（簡体字・繁体字）で個別に制作できます。画面も同じ言語に対応し、既定は日本語です。
- **安定して再現できる成果物。** レイアウトはプログラムが描画します（Satori + sharp + ffmpeg）。同じ入力からは同じ結果が得られ、文字は常に鮮明で正確です。
- **ベンダーロックインなし。** AI は OpenAI 互換エンドポイント、ストレージは Cloudflare R2・Amazon S3 などの S3 互換サービス、公開はオープンソースの Postiz。
- **データは自分の手元に。** キーは暗号化して保存し、素材は非公開バケットに置きます。データが私たちを経由することはありません。
- **回帰テストで保護。** 権限、テナント分離、組版、公開状態、タイムゾーンなどを対象とする 40 以上のオフライン回帰スクリプトを同梱。CI ではプッシュのたびにビルド、型チェック、空のデータベースへのマイグレーション適用を行います。

## 出力サンプル

<p align="center"><img src="docs/assets/samples.jpg" alt="Postloom が描画した画像のサンプル（日本語・英語・簡体字・繁体字）"></p>

上の 4 枚は、同梱のレイアウトで Postloom の描画パイプラインが実際に出力したものです（背景写真は Unsplash、[クレジット](docs/assets/CREDITS.md)）。
文字はすべてプログラムが組版しているため、言語が変わっても禁則処理や字間が崩れません。レイアウトは 16 種類を内蔵しています。

## 画面

<table>
<tr><td width="50%"><img src="docs/assets/screens/ja-today.png" alt="本日の作業：いま何をすべきか"><br><sub><b>今日の作業台：いま何をすべきか</b></sub></td><td width="50%"><img src="docs/assets/screens/ja-schedule.png" alt="毎日のタスクとスケジュール"><br><sub><b>毎日のタスクとスケジュール</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/ja-compose.png" alt="手動投稿：アカウント・言語・画像を選ぶ"><br><sub><b>手動投稿：アカウント・言語・画像を選ぶ</b></sub></td><td width="50%"><img src="docs/assets/screens/ja-templates.png" alt="レイアウトテンプレート：ページ構成はデータ"><br><sub><b>レイアウトテンプレート：ページ構成はデータ</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/ja-platforms.png" alt="プラットフォーム仕様：サイズ・枚数・文字数上限"><br><sub><b>プラットフォーム仕様：サイズ・枚数・文字数上限</b></sub></td><td width="50%"><img src="docs/assets/screens/ja-materials.png" alt="素材ライブラリ：タグ・絞り込み・利用許諾の記録"><br><sub><b>素材ライブラリ：タグ・絞り込み・利用許諾の記録</b></sub></td></tr>
<tr><td width="50%"><img src="docs/assets/screens/ja-publish.png" alt="投稿センター：状態とプラットフォーム別に結果を確認"><br><sub><b>投稿センター：状態とプラットフォーム別に結果を確認</b></sub></td><td width="50%"><img src="docs/assets/screens/ja-ai-routing.png" alt="AI モデルの割り当て：工程ごとにモデルを選択"><br><sub><b>AI モデルの割り当て：工程ごとにモデルを選択</b></sub></td></tr>
</table>

表示言語はサインイン画面とサイドバーで切り替えられます：日本語（既定）、English、简体中文、繁體中文。

## しくみ

```
テーマプール ─→ 日次計画 ─→ 制作（画像 / 動画 / 本文）─→ レビュー ─→ 投稿センター ─→ 分析
              │              │                                  │
              │      素材 · レイアウト · ブランド          Postiz（自分のインスタンス）
              └────────── ひとつの一覧を、プラットフォームの実際の結果で更新 ──────────┘
```

技術スタック：Next.js 15、Supabase（PostgreSQL + 認証）、S3 互換オブジェクトストレージ、Satori + sharp + ffmpeg による描画、OpenAI 互換ゲートウェイ、Postiz。

## クイックスタート

### Docker で試す（いちばん簡単）

Docker だけあれば、データベース、オブジェクトストレージ、アプリをまとめて起動できます。Supabase も Postiz も不要です。

```sh
git clone https://github.com/furuwa-dev/postloom.git && cd postloom
sh scripts/quickstart.sh
```

初回はイメージのビルドに数分かかります。起動したら `http://localhost:3000` を開き、`.env.quickstart` に書かれた
`ADMIN_EMAIL` / `ADMIN_PASSWORD` でサインインしてください。停止は `sh scripts/quickstart.sh down`（データは残ります）。
この構成は手元での試用向けです。公開と分析には Postiz を、文章と画像の生成には AI のキーを、サインイン後の**システム設定**で追加します。
ブラウザーは Chrome、Edge、Firefox を使ってください（Safari は HTTPS でないとサインイン状態を保持しません）。

### Supabase で運用する

必要なもの：Node.js 22、ffmpeg、Poppler、Supabase プロジェクト、S3 互換バケット。

```sh
# 1. 空の Supabase プロジェクトに supabase/migrations/ を適用し、Authentication でユーザーを作成してから、
#    ワークスペースと最初の管理者を作成します。
psql "$DIRECT_URL" -X -v workspace_slug=workspace -v workspace_name='My workspace' \
  -v admin_user_id='<auth user uuid>' -f scripts/bootstrap-workspace.sql

# 2. ブラウザーから接続情報を保存します（非公開の apps/web/.env.local に書き込まれます）
cd apps/web && npm ci && npm run setup     # http://127.0.0.1:3000/setup/database を開く

# 3. 起動
npm run dev
```

管理者のメールアドレスでサインインし、**システム設定**を開くと、データベース、素材ストレージ、SNS アカウント、Postiz、AI の 5 ステップのガイドが表示されます。
詳しい手順は [docs/GENERAL_SETUP.md](docs/GENERAL_SETUP.md) を参照してください。

## 現在の状況

最新バージョンは [Releases](https://github.com/furuwa-dev/postloom/releases) を参照してください。公開版は社内システムから汎用化したばかりのため、以下の点にご注意ください。

- 新規のホスト型 Supabase プロジェクトと Postiz のテストアカウントを使ったエンドツーエンドの検証は、公開版ではまだ記録されていません。スキーマは空の PostgreSQL 16 に適用できることを確認済みです。
- Docker でのクイックスタート（PostgreSQL + PostgREST + 内蔵アカウント）は、起動・サインイン・アップロードまでを CI で確認しています。試用向けの構成で、本番運用の実績はまだありません。
- 画面の日本語と英語は機械翻訳を一度レビューしたもの、繁体字中国語はツールによる変換です。原文は簡体字中国語でコード内にあります。翻訳の改善方法は [docs/I18N.md](docs/I18N.md) を参照してください。
- ドキュメントは日本語、コード内のコメントは中国語です。

質問や不具合は [Issues](https://github.com/furuwa-dev/postloom/issues) へ。セキュリティに関する報告は [SECURITY.md](SECURITY.md)、コントリビューションは [CONTRIBUTING.md](CONTRIBUTING.md) を参照してください。

## 開発

```sh
cd apps/web
npm run build && npm run typecheck          # どちらも成功すること
node ../../scripts/verify-<name>.cjs        # オフライン回帰
node ../../scripts/i18n-extract.cjs --check # すべての UI 文言に翻訳があること
```

コントリビューター（人間・AI を問わず）が守るルールは [AGENTS.md](AGENTS.md) にあります。

## ライセンス

[AGPL-3.0](LICENSE)。同梱フォントは SIL Open Font License に基づいて再配布しています。
[apps/web/assets/fonts/licenses](apps/web/assets/fonts/licenses/README.md) を参照してください。

Copyright (C) 2026 Postloom contributors. GNU Affero General Public License v3.0 で公開しています（[LICENSE](LICENSE)）。名称とロゴの使用については [docs/BRAND.md](docs/BRAND.md) を参照してください。
