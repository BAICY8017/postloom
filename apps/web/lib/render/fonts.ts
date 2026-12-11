// ============================================================
// 字体加载
//
// 必须是静态实例，不能用可变字体 —— Satori 读 VF 会直接崩
// （Cannot read properties of undefined）。注意有些字体是双轴
// （NotoSans 有 wght + wdth），只钉一个轴文件仍是 VF，一样会崩。
//
// 【按语言】不共用一套 CJK：简中和日文的汉字字形不一样，
// 用简中渲日文日本人一眼看得出；繁中直接缺字。
//
// 【按字重分工】标题（800）用选定的风格字体，正文（400）和
// 小字（600）一律用黑体 —— 这是经典搭配，正文用宋体压在照片上
// 反而难读。所以风格字体只需要 800 一档，省下三分之二体积。
//
// 全部加起来 100MB 出头，按「语言 + 风格」懒加载，
// 一次渲染只驻留用到的那两三个文件。
// ============================================================
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { FONT_OPTIONS, titleFontFile, type FontScheme } from '../font-options'
export type { FontScheme } from '../font-options'

export type Lang = 'zh-CN' | 'zh-TW' | 'ja' | 'en'

export interface FontSpec {
  name: string
  data: Buffer
  weight: 400 | 600 | 800
  style: 'normal'
}

/** 正文与小字用的黑体 */
const SANS: Record<Lang, string> = {
  'zh-CN': 'NotoSansSC',
  'zh-TW': 'NotoSansTC',
  ja: 'NotoSansJP',
  en: 'NotoSans',
}

export const SCHEMES = FONT_OPTIONS

/** 渲染时写进 style.fontFamily 的名字 */
export const FAMILY = 'Sans'
/**
 * 拉丁展示衬线（Playfair Display）：品牌名、封面水印、英文副标、网址、页码。
 * 高对比展示衬线是高端品牌常用的门面字体；只放拉丁字形，
 * 汉字会逐字回落到 Sans。任何语言、任何风格都装载 —— 它属于品牌，不属于某种风格
 */
export const DISPLAY = 'Display'

const cache = new Map<string, FontSpec[]>()
const loading = new Map<string, Promise<FontSpec[]>>()
const fontFiles = new Map<string,Promise<Buffer>>()
// 不同方案共用正文和补字文件；按文件复用 Buffer，避免多选几种字体就重复占用数百 MB。
function readFont(file: string) {
  let promise=fontFiles.get(file)
  if(!promise){promise=readFile(path.join(process.cwd(),'assets','fonts',file)).catch(error=>{fontFiles.delete(file);throw error});fontFiles.set(file,promise)}
  return promise
}

async function load(lang: Lang, scheme: FontScheme): Promise<FontSpec[]> {
  const sans = SANS[lang] ?? SANS['zh-CN']
  const titleFile = titleFontFile(scheme, lang)

  const [w400, w600, w800] = await Promise.all([
    readFont(`${sans}-400.ttf`),
    readFont(`${sans}-600.ttf`),
    // 标题：有风格字体就用它，没有就退回黑体的 800
    readFont(titleFile)
      .catch(() => readFont(`${sans}-800.ttf`)),
  ])

  // 统一叫同一个族名，版式代码不用关心当前是哪种语言和风格。
  // 注意 -800 只是「标题槽位」的文件名：思源宋体实际装的是 Bold(700)，
  // 800/900 那档在海报上太黑（真实反馈：字体不好看）
  const [d600, d700] = await Promise.all([
    readFont('Display-600.ttf'),
    readFont('Display-700.ttf'),
  ])
  const fonts: FontSpec[] = [
    { name: FAMILY, data: w400, weight: 400, style: 'normal' },
    { name: FAMILY, data: w600, weight: 600, style: 'normal' },
    { name: FAMILY, data: w800, weight: 800, style: 'normal' },
    { name: DISPLAY, data: d600, weight: 600, style: 'normal' },
    { name: DISPLAY, data: d700, weight: 800, style: 'normal' },
    // 英文装饰字体缺汉字时在同语言黑体里补字，不能把整句变成方框。
    { name: 'TitleFallback', data: await readFont(`${sans}-800.ttf`), weight: 800, style: 'normal' },
  ]

  // 兜底：品牌关键词、角标这些中文装饰字在任何语言的图上都会出现，
  // 英文字体没有汉字、日文字体缺一批简化字 —— 缺的字号 Satori 会
  // 逐字去后面的字体里找，追加一套简中就永远不会出豆腐块
  if (lang !== 'zh-CN') {
    const [f4, f6, f8] = await Promise.all([
      readFont('NotoSansSC-400.ttf'),
      readFont('NotoSansSC-600.ttf'),
      readFont('NotoSansSC-800.ttf'),
    ])
    fonts.push(
      { name: 'SansCJK', data: f4, weight: 400, style: 'normal' },
      { name: 'SansCJK', data: f6, weight: 600, style: 'normal' },
      { name: 'SansCJK', data: f8, weight: 800, style: 'normal' },
    )
  }
  return fonts
}

export async function getFonts(
  lang: Lang = 'zh-CN', scheme: FontScheme = 'sans',
): Promise<FontSpec[]> {
  const key = `${lang}|${scheme}`
  const hit = cache.get(key)
  if (hit) return hit
  let p = loading.get(key)
  if (!p) {
    // 并发调用时只读一次盘
    p = load(lang, scheme).then((f) => {
      cache.set(key, f)
      loading.delete(key)
      return f
    }).catch(error=>{loading.delete(key);throw error})
    loading.set(key, p)
  }
  return p
}
