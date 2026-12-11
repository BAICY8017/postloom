'use client'

// 界面语言运行时：读取所选语言的词典，把页面上的中文界面文案替换成译文。
// 匹配规则见 lib/i18n/translate.ts；这里只负责找到文字并在页面变化时跟进。
import { useEffect, useState } from 'react'
import {
  createTranslator, DEFAULT_LOCALE, LOCALE_COOKIE, LOCALES, normalizeLocale, SOURCE_LOCALE,
  type Dictionary, type Locale, type Translator,
} from '@/lib/i18n/translate'

const ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt']
// 输入框和可编辑区里的是用户自己的内容，永远不翻译。
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT'])

export function currentLocale(): Locale {
  if (typeof document === 'undefined') return SOURCE_LOCALE
  const saved = document.cookie.split('; ').find(part => part.startsWith(LOCALE_COOKIE + '='))?.split('=')[1]
  return normalizeLocale(saved) ?? normalizeLocale(navigator.language) ?? DEFAULT_LOCALE
}

export function setLocale(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`
  // 整页重载最稳：已经替换过的文字节点不保留原文，就地切换会留下上一种语言。
  window.location.reload()
}

function skipped(node: Node | null): boolean {
  for (let el = node instanceof Element ? node : node?.parentElement; el; el = el.parentElement) {
    if (SKIP.has(el.tagName) || (el as HTMLElement).isContentEditable || el.hasAttribute('data-no-i18n')) return true
  }
  return false
}

function start(translate: Translator): () => void {
  // 记下自己写进去的值：译文（日文、繁中）里也有汉字，不记会被当成新文案反复处理。
  const done = new WeakMap<Node, string>()
  const written = new WeakMap<Element, Record<string, string>>()
  let titleWritten = ''
  const text = (node: Node) => {
    const value = node.nodeValue
    if (!value || done.get(node) === value || skipped(node)) return
    const next = translate(value)
    done.set(node, next)
    if (next !== value) node.nodeValue = next
  }
  const attributes = (el: Element) => {
    // 文本框里的内容是用户写的，不翻；但它自己的提示语（placeholder 等）是界面文案。
    if (skipped(el.tagName === 'TEXTAREA' ? el.parentElement : el)) return
    for (const name of ATTRIBUTES) {
      const value = el.getAttribute(name)
      // 自己写进去的译文不再处理：日文、繁中的译文里也有汉字，再翻一次会越改越错甚至无限追加。
      if (!value || written.get(el)?.[name] === value) continue
      const next = translate(value)
      const record = written.get(el) ?? {}
      record[name] = next
      written.set(el, record)
      if (next !== value) el.setAttribute(name, next)
    }
    if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type) && el.value) {
      const next = translate(el.value)
      if (next !== el.value) el.value = next
    }
  }
  const walk = (root: Node) => {
    if (root.nodeType === Node.TEXT_NODE) { text(root); return }
    if (!(root instanceof Element)) return
    attributes(root)
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) text(node)
      else attributes(node as Element)
    }
  }
  const title = () => {
    if (document.title === titleWritten) return
    const next = translate(document.title)
    titleWritten = next
    if (next !== document.title) document.title = next
  }

  walk(document.body)
  title()
  const observer = new MutationObserver(records => {
    for (const record of records) {
      // 单个节点出错不能拖累同一批里的其它节点，否则页面会停在一半中文一半译文。
      try {
        if (record.type === 'characterData') text(record.target)
        else if (record.type === 'attributes') attributes(record.target as Element)
        else record.addedNodes.forEach(walk)
      } catch { /* 保留原文 */ }
    }
    try { title() } catch { /* 保留原标题 */ }
  })
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ATTRIBUTES,
  })

  // 浏览器自带的确认框不在页面结构里，单独包一层。
  const native = { alert: window.alert, confirm: window.confirm, prompt: window.prompt }
  window.alert = message => native.alert.call(window, translate(String(message ?? '')))
  window.confirm = message => native.confirm.call(window, translate(String(message ?? '')))
  window.prompt = (message, value) => native.prompt.call(window, translate(String(message ?? '')), value)
  return () => { observer.disconnect(); Object.assign(window, native) }
}

export default function I18nRuntime() {
  useEffect(() => {
    const locale = currentLocale()
    const reveal = () => document.documentElement.removeAttribute('data-i18n')
    document.documentElement.lang = locale
    if (locale === SOURCE_LOCALE) { reveal(); return }
    let stop = () => {}
    let cancelled = false
    fetch(`/i18n/${locale}.json`)
      .then(response => response.ok ? response.json() as Promise<Dictionary> : Promise.reject())
      .then(dictionary => { if (!cancelled) stop = start(createTranslator(dictionary)) })
      // 词典读不到时退回中文原文，页面照常可用。
      .catch(() => {})
      .finally(reveal)
    return () => { cancelled = true; stop() }
  }, [])
  return null
}

/** 语言下拉。选项文字是各语言的自称，不进词典。 */
export function LanguageSwitch({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const [locale, setCurrent] = useState<Locale>(SOURCE_LOCALE)
  useEffect(() => { setCurrent(currentLocale()) }, [])
  return (
    <select data-no-i18n className={className} style={style} aria-label="Language" value={locale}
      onChange={event => setLocale(event.target.value as Locale)}>
      {LOCALES.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
    </select>
  )
}
