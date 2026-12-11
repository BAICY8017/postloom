// ============================================================
// PDF 拆图
//
// 运营手上的产品手册、报价单、活动介绍大多是 PDF。
// 入库时拆成一页一张图，之后就和普通素材一样能被自动选、被打标。
//
// 用 poppler 的 pdftoppm 而不是纯 JS 方案：后者要拖进 canvas
// 原生依赖，体积和故障面都更大，而这个二进制只有 2MB。
// ============================================================
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const run = promisify(execFile)

/** 一次最多拆这么多页 —— 几十页的手册全进图库只会淹没有用的素材 */
export const MAX_PDF_PAGES = 20

export interface PdfPage { index: number; jpeg: Buffer }

export async function pdfToImages(
  pdf: Buffer, opts: { maxPages?: number; dpi?: number } = {},
): Promise<PdfPage[]> {
  const max = Math.min(opts.maxPages ?? MAX_PDF_PAGES, 50)
  const dir = await mkdtemp(path.join(tmpdir(), 'pdf-'))
  try {
    const src = path.join(dir, 'in.pdf')
    await writeFile(src, pdf)

    // -r 150 对 A4 约 1240×1754，够做素材又不会太占空间
    await run('pdftoppm', [
      '-jpeg', '-jpegopt', 'quality=85',
      '-r', String(opts.dpi ?? 150),
      '-f', '1', '-l', String(max),
      src, path.join(dir, 'p'),
    ], { timeout: 120_000, maxBuffer: 1024 * 1024 })

    const files = (await readdir(dir))
      .filter((f) => f.startsWith('p') && f.endsWith('.jpg'))
      .sort()   // pdftoppm 输出 p-01.jpg / p-02.jpg，字典序即页序
    return Promise.all(
      files.map(async (f, i) => ({ index: i + 1, jpeg: await readFile(path.join(dir, f)) })),
    )
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** 探测运行环境有没有 pdftoppm，界面据此决定要不要放开 PDF 上传 */
export async function pdfSupported(): Promise<boolean> {
  try {
    await run('pdftoppm', ['-v'], { timeout: 5000 })
    return true
  } catch {
    return false
  }
}
