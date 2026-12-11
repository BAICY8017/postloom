/** @type {import('next').NextConfig} */
const nextConfig = {
  // 产出自包含运行时，Docker 镜像可以只带必要依赖
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  // 自托管构建与线上服务共用小内存主机，限制静态生成 worker 数量。
  ...(process.env.BUILD_CPUS === '1' ? { experimental: { cpus: 1 } } : {}),
  // resvg 是带 .node 二进制的原生模块，webpack 打不了；
  // sharp 同理。必须留在 node_modules 里由运行时 require
  serverExternalPackages: ['@resvg/resvg-js', 'sharp'],
  images: {
    // 所有图片都是对象存储的预签名 URL 或 data URI，从不走 Next 的图片优化。
    // standalone 运行时默认仍带着 /_next/image 端点，用不到就关掉，少一个对外可达的处理器。
    unoptimized: true,
    remotePatterns: [],
  },
}
export default nextConfig
