export type FontScheme = 'sans' | 'serif' | 'smiley' | 'wenkai' | 'huangyou' | 'xiaowei' | 'kuaile' | 'mashanzheng' | 'display' | 'cormorant' | 'mincho'
export const FONT_OPTIONS: { key: FontScheme; label: string; hint: string }[] = [
  {key:'sans',label:'思源黑体',hint:'简洁清晰，适合信息类内容'},
  {key:'serif',label:'思源宋体',hint:'典雅杂志感，支持简繁日英'},
  {key:'wenkai',label:'霞鹜文楷',hint:'手写楷体，支持简繁日'},
  {key:'smiley',label:'得意黑',hint:'活泼有力，简体中文与日文'},
  {key:'huangyou',label:'庆科黄油体',hint:'圆润俏皮，简体中文'},
  {key:'xiaowei',label:'站酷小薇体',hint:'文艺衬线，简体中文'},
  {key:'kuaile',label:'站酷快乐体',hint:'轻松可爱，简体中文'},
  {key:'mashanzheng',label:'马善政毛笔楷书',hint:'书法风格，简体中文'},
  {key:'display',label:'优雅展示衬线',hint:'英文字母与数字，中文回落黑体'},
  {key:'cormorant',label:'古典英文衬线',hint:'英文字母与数字，中文回落黑体'},
  {key:'mincho',label:'日式明朝体',hint:'日文专用，其他语言回落黑体'},
]
export const SANS_FILES: Record<string,string> = {'zh-CN':'NotoSansSC','zh-TW':'NotoSansTC',ja:'NotoSansJP',en:'NotoSans'}
export const TITLE_FILES: Record<FontScheme,Partial<Record<string,string>>> = {
  sans:{},serif:{'zh-CN':'SerifSC-800.ttf','zh-TW':'SerifTC-800.ttf',ja:'SerifJP-800.ttf',en:'SerifLatin-800.ttf'},
  smiley:{'zh-CN':'Smiley-800.ttf',ja:'Smiley-800.ttf'},wenkai:{'zh-CN':'WenKai-800.ttf','zh-TW':'WenKai-800.ttf',ja:'WenKai-800.ttf'},
  huangyou:{'zh-CN':'HuangYou-800.ttf'},xiaowei:{'zh-CN':'XiaoWei-800.ttf'},kuaile:{'zh-CN':'KuaiLe-800.ttf'},mashanzheng:{'zh-CN':'MaShanZheng-800.ttf'},
  display:{'zh-CN':'Display-700.ttf','zh-TW':'Display-700.ttf',ja:'Display-700.ttf',en:'Display-700.ttf'},
  cormorant:{'zh-CN':'Cormorant-500.ttf','zh-TW':'Cormorant-500.ttf',ja:'Cormorant-500.ttf',en:'Cormorant-500.ttf'},mincho:{ja:'ShipporiMincho-500.ttf'},
}
export function titleFontFile(scheme: FontScheme, lang: string) {
  return TITLE_FILES[scheme]?.[lang] || `${SANS_FILES[lang] || SANS_FILES['zh-CN']}-800.ttf`
}
