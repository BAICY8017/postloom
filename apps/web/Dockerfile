# ============================================================
# Postloom · Next.js standalone 镜像
# 多阶段构建，最终镜像仅含运行时必需文件（约 150–250MB）
# ============================================================

# ---------- deps ----------
FROM node:25-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json* ./
RUN npm ci --prefer-offline --no-audit --no-fund

# ---------- builder ----------
FROM node:25-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV BUILD_CPUS=1
# NEXT_PUBLIC_* 会被打进前端产物，必须在构建时给出：
#   docker build --build-arg NEXT_PUBLIC_SUPABASE_URL=... --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=... apps/web
# 本机 PostgreSQL 模式改传 NEXT_PUBLIC_LOCAL_AUTH=true，登录只调用同源接口，不需要这两项。
ARG NEXT_PUBLIC_LOCAL_AUTH=false
ARG NEXT_PUBLIC_SUPABASE_URL=
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=
ENV NEXT_PUBLIC_LOCAL_AUTH=$NEXT_PUBLIC_LOCAL_AUTH
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
# 字体已独立复制到运行镜像；移除追踪产物中的重复副本，避免每次发版再占一层字体空间。
RUN npm run build && npm run typecheck && rm -rf .next/standalone/assets

# ---------- runner ----------
FROM node:25-alpine AS runner
WORKDIR /app
# poppler 用来把 PDF 拆成图；ffmpeg 负责图片轮播和真实素材短视频的剪辑、字幕压制。
# 文字和品牌资产由程序叠加，不交给视频模型重画。
RUN apk add --no-cache libc6-compat poppler-utils ffmpeg
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
# 必须绑 0.0.0.0，否则只监听容器主机名，127.0.0.1 不可达
ENV HOSTNAME=0.0.0.0

# 非 root 运行
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001

COPY --from=builder /app/public ./public
# 渲染用的静态字体。standalone 只追踪 import 到的文件，
# 运行时 fs.readFile 的资源必须显式拷进来
COPY --from=builder /app/assets ./assets
COPY --from=builder /app/ops ./ops
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

ARG GIT_SHA=local
ENV GIT_SHA=$GIT_SHA

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
