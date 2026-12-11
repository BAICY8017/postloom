'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import StoryPageEditor, { type StoryPage, type Picture } from './story-page-editor'
import './story-editor.css'
import type { StoryTiming } from '@/lib/story-timing'
import BriefAssistant from './brief-assistant'
import { STYLE_PACKS } from '@/lib/render/styles'
import CopyVoicePicker from './copy-voice-picker'
import { normalizeCopyVoice } from '@/lib/ai/copy-voice'
import { supportsContentLanguage } from '@/lib/content-language'

// 网络断开时要退出等待态；后台可能已接到任务，不能诱导运营连点重试。
async function editorRequest(url: string, init?: RequestInit) {
  try { return await fetch(url, init) }
  catch { return Response.json({ error: '网络连接中断，请刷新查看任务状态，勿重复提交。' }, { status: 503 }) }
}

interface Spec { id: string; label: string; platform: string; width: number; height: number; max_images?: number | null }
interface Account { id: string; name: string; spec_id: string; language: string }
interface Language { code: string; label: string; market?: string | null }
type Page = StoryPage
interface Inspiration { id: string; title: string; url: string | null }
type InspirationFocus = 'composition' | 'color' | 'light' | 'style'
type QrCh = 'wecom' | 'line' | 'whatsapp'
const QR: { id: QrCh; label: string }[] = [
  { id: 'wecom', label: '企业微信' }, { id: 'line', label: 'LINE' }, { id: 'whatsapp', label: 'WhatsApp' },
]
const STEPS = ['填写需求', '审核与生成', '导出或发布']
const STATUS: Record<string, string> = {
  draft: '策划待审核', queued: '排队中', running: '正在生图', compositing: '正在排版', done: '已完成', failed: '失败',
}
export default function AigcWizard({ id, data, reload }: {
  id: string
  data: { item: Record<string, unknown>; specs: Spec[]; accounts: Account[]; languages: Language[]; renders: unknown[];workspacePages?:{pages:Page[];timing:StoryTiming}|null;brandOptions?:Record<string,string> }
  reload: () => Promise<void>
}) {
  const router = useRouter()
  const item = data.item
  const [timing, setTiming] = useState<StoryTiming>(data.workspacePages?.timing??{})
  const [pages, setPages] = useState<Page[]>(data.workspacePages?.pages??[])
  const [pagesReady, setPagesReady] = useState(Boolean(data.workspacePages))
  const [pagesError, setPagesError] = useState('')
  const pagesRef = useRef<Page[]>([])
  pagesRef.current = pages
  const [step, setStep] = useState(data.workspacePages?.pages.length?2:1)
  const restoredStep = useRef(false)
  const dirtyPages = useRef(new Set<string>())
  const [dirtyCount, setDirtyCount] = useState(0)
  const [selectedPage, setSelectedPage] = useState('')
  const [accountDrafts, setAccountDrafts] = useState<Record<string, { caption: string; hashtags: string[] }>>({})
  const [accountDirty, setAccountDirty] = useState(false)
  const [masterDirty, setMasterDirty] = useState(false)
  const [specId, setSpecId] = useState((item.aigc_spec_id as string) ?? data.specs[0]?.id ?? '')
  const languagesForSpec = (sid: string) => {
    const platform = data.specs.find(s => s.id === sid)?.platform ?? ''
    return data.languages.filter(l => data.accounts.some(a => a.spec_id === sid && supportsContentLanguage(platform, l.code, a.language))).map(l => l.code)
  }
  const initialSpecId = (item.aigc_spec_id as string) ?? data.specs[0]?.id ?? ''
  const languagesForInitialSpec = languagesForSpec(initialSpecId)
  const savedLanguage = item.source_language as string | undefined
  const defaultLanguage = data.accounts.find(a => a.spec_id === initialSpecId)?.language ?? ''
  const initialLanguage = savedLanguage && languagesForInitialSpec.includes(savedLanguage)
    ? savedLanguage : languagesForInitialSpec.includes(defaultLanguage) ? defaultLanguage : languagesForInitialSpec[0] ?? ''
  const [targetLanguage, setTargetLanguage] = useState(initialLanguage)
  const [pageCount, setPageCount] = useState(Number(item.aigc_page_count ?? 5))
  const [brief, setBrief] = useState((item.brief as string) ?? '')
  const savedRefs = (item.gen_refs ?? {}) as { logo?: boolean; qr?: QrCh[]; website?: boolean; inspiration_focus?: InspirationFocus[]; creative_intent?: string; copy_voice?: string; layout_mode?: string; layout_style?: string; layout_reason?: string }
  const [layoutChoice, setLayoutChoice] = useState(savedRefs.layout_mode === 'manual' ? savedRefs.layout_style || 'classic' : 'auto')
  const [copyVoice, setCopyVoice] = useState(normalizeCopyVoice(savedRefs.copy_voice))
  const [creativeIntent, setCreativeIntent] = useState(savedRefs.creative_intent ?? '')
  const [useLogo, setUseLogo] = useState(savedRefs.logo !== false)
  const [qrs, setQrs] = useState<QrCh[]>(savedRefs.qr ?? [])
  const [useSite, setUseSite] = useState(Boolean(savedRefs.website))
  const [inspirationFocus, setInspirationFocus] = useState<InspirationFocus[]>(savedRefs.inspiration_focus ?? ['composition', 'color', 'light', 'style'])
  const [inspirations, setInspirations] = useState<Inspiration[]>([])
  const [inspirationProfile, setInspirationProfile] = useState<Record<string, string>>({})
  const inspirationInput = useRef<HTMLInputElement>(null)
  const [referenceUrl, setReferenceUrl] = useState('')
  const [brand, setBrand] = useState({ logo: Boolean(data.brandOptions?.logoLight), qr: { wecom: Boolean(data.brandOptions?.qrWecom||data.brandOptions?.qrCode), line: Boolean(data.brandOptions?.qrLine), whatsapp: Boolean(data.brandOptions?.qrWhatsapp) }, website: data.brandOptions?.website??'' })
  const [accountIds, setAccountIds] = useState<string[]>((item.account_ids ?? []) as string[])
  const [masterCaption, setMasterCaption] = useState((item.master_caption as string) ?? '')
  const [masterTags, setMasterTags] = useState<string[]>((item.master_hashtags ?? []) as string[])
  const [busy, setBusy] = useState<string | null>(null)
  const [operationSeconds, setOperationSeconds] = useState(0)
  useEffect(() => {
    setOperationSeconds(0)
    if (!busy) return
    const started = Date.now()
    const timer = setInterval(() => setOperationSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [lightbox, setLightbox] = useState<string | null>(null)

  const loadPages = useCallback(async () => {
    const r = await editorRequest(`/api/content/${id}/pages`)
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !Array.isArray(j.pages)) { setPagesError(j.error ?? '页面读取失败，请重试'); return false }
    setTiming(j.timing ?? {})
    setPages(previous => j.pages.map((p: Page) => dirtyPages.current.has(p.id) ? previous.find(x => x.id === p.id) ?? p : p))
    setPagesError(''); setPagesReady(true)
    return true
  }, [id])

  const loadInspirations = useCallback(async () => {
    const r = await editorRequest(`/api/content/${id}/inspiration`)
    const j = await r.json().catch(() => ({}))
    if (r.ok) { setInspirations(j.assets ?? []); setInspirationProfile(j.profile ?? {}) }
  }, [id])

  useEffect(() => {
    if (!data.workspacePages) void loadPages()
    void loadInspirations()
    if(!data.brandOptions) void editorRequest('/api/brand').then((r) => r.json()).then((j) => {
      const bc = (j.tenant?.brand_config ?? {}) as Record<string, string>
      setBrand({
        logo: Boolean(bc.logoLight),
        qr: { wecom: Boolean(bc.qrWecom || bc.qrCode), line: Boolean(bc.qrLine), whatsapp: Boolean(bc.qrWhatsapp) },
        website: bc.website ?? '',
      })
    }).catch(() => {})
  // 首次页面数据与母内容一起返回；后续保存后的回读仍走 loadPages，不能用初始稿覆盖未保存修改。
  }, [loadPages, loadInspirations])

  useEffect(() => {
    if (pages.length && !restoredStep.current) { restoredStep.current = true; setStep(2) }
  }, [pages.length])
  useEffect(() => {
    if (accountDirty) return
    const next: Record<string, { caption: string; hashtags: string[] }> = {}
    for (const value of data.renders as { account_id: string; caption: string; hashtags: string[]; language?: string }[]) {
      if (value.language && value.language !== targetLanguage) continue
      next[value.account_id] = { caption: value.caption ?? '', hashtags: value.hashtags ?? [] }
    }
    setAccountDrafts(next)
  }, [data.renders, accountDirty, targetLanguage])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyPages.current.size || accountDirty || masterDirty) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [accountDirty, masterDirty])

  const processing = pages.some((p) => ['queued', 'running', 'compositing'].includes(p.status))
  useEffect(() => {
    if (!processing) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      if (document.hidden) { timer = setTimeout(poll, 6000); return }
      const r = await editorRequest(`/api/content/${id}/pages?status_only=1`)
      const j = await r.json().catch(() => ({}))
      if (stopped) return
      if (r.ok && Array.isArray(j.pages)) {
        setPagesError('')
        const statuses = j.pages as Page[]
        const completed = statuses.some(p => ['done', 'failed'].includes(p.status) && pagesRef.current.some(old => old.id === p.id && ['queued', 'running', 'compositing'].includes(old.status)))
        if (completed) { await loadPages(); await reload() }
        else setPages(xs => xs.map(p => ({ ...p, ...statuses.find(x => x.id === p.id) })))
      }
      if (!r.ok || !Array.isArray(j.pages)) setPagesError('进度暂时读取失败，正在自动重试；请勿重复提交。')
      if (!stopped) timer = setTimeout(poll, 4000)
    }
    timer = setTimeout(poll, 2000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [processing, loadPages, reload])

  const spec = data.specs.find((s) => s.id === specId)
  const countOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => n <= (spec?.max_images || 9))
  const specLanguages = languagesForSpec(specId)
  const availableAccounts = data.accounts.filter((a) => a.spec_id === specId && supportsContentLanguage(spec?.platform ?? '', targetLanguage, a.language))
  const availableAccountIds = new Set(availableAccounts.map((a) => a.id))
  const targetAccountIds = accountIds.filter((x) => availableAccountIds.has(x))
  const done = pages.filter((p) => p.status === 'done').length
  const waiting = pages.filter((p) => ['draft', 'failed'].includes(p.status)).length
  const overall = pages.length ? Math.round(pages.reduce((n, p) => n + (p.progress ?? 0), 0) / pages.length) : 0
  const canOpenStep = (n: number) => n === 1 || (n === 2 ? pages.length > 0 : pages.length > 0 && done === pages.length && !dirtyCount)
  const unconfirmed = pages.filter(p => !p.image_url && !p.brand_layout.editor?.planConfirmed).length
  const currentPage = pages.find(p => p.id === selectedPage) ?? pages[0]
  const frozen = Boolean(item.publish_locked)

  function chooseSpec(nextSpecId: string, maxImages: number | null | undefined) {
    setSpecId(nextSpecId)
    setPageCount((n) => Math.min(n, maxImages || 9))
    const nextLanguages = languagesForSpec(nextSpecId)
    if (!nextLanguages.includes(targetLanguage)) setTargetLanguage(nextLanguages[0] ?? '')
  }

  async function patchContent(body: Record<string, unknown>) {
    const r = await editorRequest(`/api/content/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!r.ok) setMsg({ ok: false, text: (await r.json()).error ?? '保存失败' })
    return r.ok
  }

  async function makePlan() {
    if (!specId || !creativeIntent.trim() || !brief.trim()) return
    setBusy('plan'); setMsg(null)
    try {
      const r = await editorRequest(`/api/content/${id}/pages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brief: brief.trim(), creative_intent: creativeIntent.trim(), spec_id: specId, source_language: targetLanguage, page_count: pageCount,
          gen_refs: { logo: useLogo, qr: qrs, website: useSite, inspiration_focus: inspirationFocus, creative_intent: creativeIntent.trim(), copy_voice: copyVoice, layout_mode: layoutChoice === 'auto' ? 'auto' : 'manual', layout_style: layoutChoice } }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: j.error ?? '策划失败' }); return }
      if (!(await loadPages())) return
      await reload(); setStep(2)
      setMsg({ ok: true, text: `已拆成 ${j.count} 页，并为每页准备了 AI 生图提示词和图库备选背景` })
    } catch { setMsg({ ok: false, text: '策划状态读取失败，请刷新确认后再继续，勿重复提交。' }) }
    finally { setBusy(null) }
  }

  function editPage(pageId: string, patch: Partial<Page>) {
    setMsg(null)
    dirtyPages.current.add(pageId); setDirtyCount(dirtyPages.current.size)
    setPages(xs => xs.map(x => x.id === pageId ? { ...x, ...patch, brand_layout: { ...(patch.brand_layout ?? x.brand_layout), editor: { ...(patch.brand_layout?.editor ?? x.brand_layout.editor), planConfirmed: false } } } : x))
  }

  async function savePage(page: Page, mode?: 'compose' | 'generate') {
    const editor = { ...page.brand_layout.editor, renderMode: mode ?? page.brand_layout.editor?.renderMode
      ?? (page.background_mode === 'library' || page.generated_material_id ? 'compose' : 'generate') }
    const r = await editorRequest(`/api/content/${id}/pages`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_id: page.id, role: page.role, title: page.title, subtitle: page.subtitle, bullets: page.bullets,
        visual_brief: page.visual_brief, prompt: page.prompt, background_mode: mode === 'generate' ? 'generate' : page.background_mode,
        ...(page.background_material_id ? { background_material_id: page.background_material_id } : {}),
        brand_layout: { ...page.brand_layout, editor } }),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error ?? '页面保存失败')
    dirtyPages.current.delete(page.id); setDirtyCount(dirtyPages.current.size)
    setPages(xs => xs.map(p => p.id === page.id ? { ...p, status: 'draft', progress: 0,
      background_mode: mode === 'generate' ? 'generate' : p.background_mode,
      brand_layout: { ...p.brand_layout, editor } } : p))
  }

  async function renderPage(page: Page, mode: 'compose' | 'generate') {
    setBusy(mode === 'compose' ? 'compose' : 'page'); setMsg(null)
    try {
      await savePage(page, mode)
      if (mode === 'compose') {
        const r = await editorRequest(`/api/content/${id}/compose-page`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page_id: page.id }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error ?? '排版保存失败')
        await loadPages(); await reload()
        setMsg({ ok: true, text: '本页成品已更新，使用所选底图，未调用 AI 生图。' })
      } else await queue(page.id)
    }
    catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '保存失败' }) }
    finally { setBusy(null) }
  }

  async function saveDraft(page: Page) {
    setBusy('save-page')
    try { await savePage(page); await loadPages(); setMsg({ ok: true, text: '修改已保存，更新排版后可导出。' }) }
    catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '保存失败' }) }
    finally { setBusy(null) }
  }

  async function confirmPlan(page: Page) {
    setBusy('confirm')
    try {
      if (!page.title.trim() || (page.background_mode === 'library' ? !page.background : !page.prompt.trim())) throw new Error('请填写标题，并选择素材或保留完整生图提示词')
      await savePage({ ...page, brand_layout: { ...page.brand_layout, editor: { ...page.brand_layout.editor, planConfirmed: true } } }, page.background_mode === 'library' ? 'compose' : 'generate')
      const next = pages.find(p => p.id !== page.id && !p.image_url && !p.brand_layout.editor?.planConfirmed)
      if (next) setSelectedPage(next.id)
      setMsg({ ok: true, text: next ? '本页已确认，继续审核下一页。' : '所有页面已确认，可以开始整套生成。' })
    } catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '确认失败' }) }
    finally { setBusy(null) }
  }

  async function generateWaiting() {
    if (unconfirmed) { setMsg({ ok: false, text: '请逐页确认策划和选图后再生成' }); return }
    setBusy('queue')
    try {
      for (const page of pages) if (dirtyPages.current.has(page.id)) await savePage(page)
      await queue()
    } catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '保存失败' }) }
    finally { setBusy(null) }
  }

  async function uploadPageReference(page: Page, file: File) {
    if ((page.page_references?.length ?? 0) >= 3) { setMsg({ ok: false, text: '每页最多 3 张参考图，请先移除一张。' }); return }
    setBusy('page-reference')
    try {
      const form = new FormData(); form.set('page_id', page.id); form.set('file', file)
      const r = await editorRequest(`/api/content/${id}/page-reference`, { method: 'POST', body: form })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? '上传失败')
      const refs: Picture[] = [...(page.page_references ?? []), j.reference]
      editPage(page.id, { page_references: refs, brand_layout: { ...page.brand_layout,
        editor: { ...page.brand_layout.editor, renderMode: 'generate', referenceIds: refs.map(ref => ref.id) } } })
      setMsg({ ok: true, text: '已添加本页参考图，点击重新生成背景后应用。' })
    } catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '上传失败' }) }
    finally { setBusy(null) }
  }

  function toggleFocus(value: InspirationFocus) {
    setInspirationFocus((xs) => xs.includes(value) ? xs.filter((x) => x !== value) : [...xs, value])
  }

  async function uploadInspirations(files: FileList | null) {
    const list = Array.from(files ?? []).slice(0, Math.max(0, 3 - inspirations.length))
    if (!list.length) return
    setBusy('inspiration'); setMsg(null)
    try {
      const signed = await editorRequest(`/api/content/${id}/inspiration`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sign', files: list.map((f) => ({ name: f.name, type: f.type, size: f.size })) }),
      })
      const sj = await signed.json().catch(() => ({}))
      if (!signed.ok) throw new Error(sj.error ?? '获取上传地址失败')
      const slots = sj.files as { id: string; key: string; uploadUrl: string }[]
      await Promise.all(slots.map(async (slot, i) => {
        const put = await editorRequest(slot.uploadUrl, { method: 'PUT', body: list[i], headers: { 'Content-Type': list[i].type } })
        if (!put.ok) throw new Error(`${list[i].name} 上传失败`)
      }))
      const registered = await editorRequest(`/api/content/${id}/inspiration`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register', items: slots.map((slot, i) => ({
          id: slot.id, key: slot.key, name: list[i].name, type: list[i].type, size: list[i].size,
        })) }),
      })
      const rj = await registered.json().catch(() => ({}))
      if (!registered.ok) throw new Error(rj.error ?? '分析灵感图失败')
      setInspirations(rj.assets ?? []); setInspirationProfile(rj.profile ?? {})
      setMsg({ ok: true, text: '灵感图已提炼为构图、色彩、光线和摄影风格；原图不会作为发布背景' })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : '上传失败' })
    } finally {
      setBusy(null)
      if (inspirationInput.current) inspirationInput.current.value = ''
    }
  }

  async function detachInspiration(materialId: string) {
    setBusy(`detach-${materialId}`)
    const r = await editorRequest(`/api/content/${id}/inspiration`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'detach', material_id: materialId }),
    })
    const j = await r.json().catch(() => ({})); setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '移除失败' }); return }
    setInspirations(j.assets ?? []); setInspirationProfile(j.profile ?? {})
  }

  async function importInspirationUrl() {
    if (!referenceUrl.trim()) return
    setBusy('inspiration-url'); setMsg(null)
    try {
      const response = await editorRequest(`/api/content/${id}/inspiration`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import_url', url: referenceUrl.trim() }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? '参考链接读取失败')
      setInspirations(body.assets ?? []); setInspirationProfile(body.profile ?? {})
      setReferenceUrl('')
      setMsg({ ok: true, text: `已读取「${body.source?.title || '小红书参考'}」，只会借鉴主题角度、结构和视觉规律` })
    } catch (error) {
      setMsg({ ok: false, text: error instanceof Error ? error.message : '参考链接读取失败' })
    } finally {
      setBusy(null)
    }
  }

  async function queue(pageId?: string) {
    setBusy(pageId ?? 'queue'); setMsg(null)
    const r = await editorRequest(`/api/content/${id}/queue-pages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page_id: pageId, require_confirmation: true }),
    })
    const j = await r.json().catch(() => ({})); setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '排队失败' }); return }
    setMsg({ ok: true, text: `已提交 ${j.queued} 页，处理进度见下方。` })
    await loadPages(); setStep(2)
  }

  async function makeCaption() {
    setBusy('caption'); setMsg(null)
    const r = await editorRequest(`/api/content/${id}/master-caption`, { method: 'POST' })
    const j = await r.json().catch(() => ({})); setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '生成文案失败' }); return }
    setMasterCaption(j.caption ?? ''); setMasterTags(j.hashtags ?? []); await reload(); setStep(2)
  }

  async function saveCaption() {
    setBusy('saveCaption')
    const r = await editorRequest(`/api/content/${id}/master-caption`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caption: masterCaption, hashtags: masterTags }),
    })
    if (r.ok) setMasterDirty(false)
    setBusy(null); setMsg({ ok: r.ok, text: r.ok ? '统一文案已保存' : '保存失败' })
  }

  async function toggleAccount(aid: string) {
    const next = accountIds.includes(aid) ? accountIds.filter((x) => x !== aid) : [...accountIds, aid]
    setBusy('accounts')
    try { if (await patchContent({ account_ids: next })) setAccountIds(next) }
    catch { setMsg({ ok: false, text: '账号选择保存失败，请重试' }) }
    finally { setBusy(null) }
  }

  async function prepareAccounts() {
    setBusy('account-copy'); setMsg(null)
    try {
      if (!(await patchContent({ account_ids: targetAccountIds }))) return
      if (!(await persistMaster())) return
      const r = await editorRequest(`/api/content/${id}/caption`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.results?.length || j.results.some((x: { ok: boolean }) => !x.ok)) throw new Error(j.error ?? '账号正文未全部保存')
      setAccountDirty(false); await reload()
      setMsg({ ok: true, text: '账号正文已生成，请检查并修改后保存。' })
    } catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '生成失败' }) }
    finally { setBusy(null) }
  }

  async function persistMaster() {
    const r = await editorRequest(`/api/content/${id}/master-caption`, { method: 'PATCH',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caption: masterCaption, hashtags: masterTags }) })
    if (!r.ok) { setMsg({ ok: false, text: (await r.json().catch(() => ({}))).error ?? '统一正文保存失败' }); return false }
    setMasterDirty(false); return true
  }

  async function persistAccounts() {
    for (const aid of targetAccountIds) {
      const draft = accountDrafts[aid]
      if (!draft?.caption.trim()) { setMsg({ ok: false, text: '请先生成或填写所有目标账号正文' }); return false }
      const r = await editorRequest(`/api/content/${id}/caption`, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_id: aid, ...draft }) })
      if (!r.ok) { setMsg({ ok: false, text: (await r.json().catch(() => ({}))).error ?? '账号正文保存失败' }); return false }
    }
    setAccountDirty(false); return true
  }

  async function saveAccounts() {
    setBusy('save-accounts')
    try { if (await persistAccounts()) { await reload(); setMsg({ ok: true, text: '账号正文已保存' }) } }
    catch { setMsg({ ok: false, text: '保存失败，请重试' }) }
    finally { setBusy(null) }
  }

  async function publish() {
    if (!targetAccountIds.length) return
    setBusy('publish')
    try {
      if (!(await patchContent({ account_ids: targetAccountIds })) || !(await persistMaster()) || !(await persistAccounts())) return
      const r = await editorRequest('/api/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content_id: id }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? '建立任务失败')
      router.push(`/publish?content_id=${encodeURIComponent(id)}`)
    } catch (error) { setMsg({ ok: false, text: error instanceof Error ? error.message : '建立任务失败' }) }
    finally { setBusy(null) }
  }

  if (!pagesReady) return <div className="story-workspace story-loading" role="status">{pagesError ? <><p role="alert">{pagesError}</p><button className="btn" onClick={() => void loadPages()}>重新读取页面</button></> : <><div className="story-skeleton" /><p>正在读取策划与成品…</p></>}</div>
  const reviewing = !processing && !pages.some(p => p.image_url)
  return <div className="story-workspace">
    {pagesError && <div role="alert" className="alert alert-danger">{pagesError}<button className="btn btn-sm" onClick={() => void loadPages()}>重新读取</button></div>}
    {savedRefs.layout_reason && <p className="alert alert-ok">本套版式：{STYLE_PACKS.find(s=>s.id===savedRefs.layout_style)?.name || '已选定'} · {savedRefs.layout_reason}</p>}
    {busy && <div role="status" className="story-live-operation"><div><b>{busy === 'plan' ? 'AI 正在策划每一页的内容与画面' : busy === 'compose' ? '正在保存文字成品，不重新生图' : busy === 'caption' ? 'AI 正在撰写发布正文' : '正在保存或提交，请稍候'}</b><p className="mute">已等待 {operationSeconds} 秒{busy === 'plan' ? ' · 策划返回后会展示全部页面，尚未开始生图' : ''}</p></div></div>}
    <div className="story-step-rail" style={S.rail}>{STEPS.map((name, i) => <button key={name} disabled={!canOpenStep(i + 1) || busy !== null} style={{ ...S.step, ...(step === i + 1 ? S.stepOn : {}) }} onClick={() => setStep(i + 1)}>{i + 1} · {name}</button>)}</div>
    {msg && <div role="status" className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'}>{msg.text}</div>}
    {frozen && <div className="alert alert-warn">这套内容已进入发布任务，图片和账号正文已锁定。修改前请先删除尚未提交的任务；已交付的版本请新建内容。</div>}
    <div style={S.panel}>
      <div style={S.head}><b>第 {step} 步 · {STEPS[step - 1]}</b></div>
      {step === 1 && <>
        <p style={S.hint}>写清楚要宣传什么，生成后可以逐页换图、改字和调整正文。</p>
        <fieldset disabled={busy !== null || pages.length > 0} style={{ border: 0, padding: 0 }}>
          <div style={S.specGrid}>{data.specs.map(x => <button key={x.id} style={{ ...S.spec, ...(specId === x.id ? S.specOn : {}) }} onClick={() => chooseSpec(x.id, x.max_images)}><b>{x.label}</b><small>{x.width}×{x.height}</small></button>)}</div>
          <div style={S.row}><span>成品语言</span>{specLanguages.map(code => <button key={code} style={{ ...S.chip, ...(targetLanguage === code ? S.chipOn : {}) }} onClick={() => setTargetLanguage(code)}>{data.languages.find(l => l.code === code)?.label ?? code}</button>)}</div>
          <div style={S.row}><span>页数</span>{countOptions.map(n => <button key={n} style={{ ...S.chip, ...(pageCount === n ? S.chipOn : {}) }} onClick={() => setPageCount(n)}>{n} 页</button>)}</div>
          <label style={S.field}>本次主要想体现什么<input className="input" value={creativeIntent} onChange={e => setCreativeIntent(e.target.value)} maxLength={160} placeholder="想突出原文中的哪种场景、关系或体验？" /></label>
          <label style={{ ...S.field, marginTop: 12 }}>内容要点与可用事实<textarea className="input" rows={5} value={brief} onChange={e => setBrief(e.target.value)} placeholder="粘贴原始内容和确定的事实，系统会提炼标题与图说；需逐字保留的句子请注明。" /></label>
          <label style={S.field}>图文版式<select className="input" value={layoutChoice} onChange={e=>setLayoutChoice(e.target.value)}><option value="auto">根据内容自动选择 · 避开最近版式</option>{STYLE_PACKS.map(s=><option key={s.id} value={s.id}>{s.name} · {s.note}</option>)}</select><small>整套固定一套字体、标题落点与装饰。重做同一页不会随机换样。</small></label>
          <CopyVoicePicker value={copyVoice} onChange={setCopyVoice} disabled={busy !== null || pages.length > 0} />
          {!pages.length && <BriefAssistant id={id} title={String(item.title ?? '')} intent={creativeIntent} brief={brief} adopt={(nextIntent, nextBrief) => { setCreativeIntent(nextIntent); setBrief(nextBrief) }} />}
          <details style={{ marginTop: 16 }}><summary>参考图与品牌设置（可选）</summary>
            <p className="mute">整套参考用于统一摄影气质，也可以后续为每页单独选择参考。</p>
            <button className="btn" disabled={inspirations.length >= 3} onClick={() => inspirationInput.current?.click()}>上传整套参考图</button>
            <input ref={inspirationInput} type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple hidden onChange={e => void uploadInspirations(e.target.files)} />
            <div style={S.referenceUrlRow}><input className="input" value={referenceUrl} onChange={e => setReferenceUrl(e.target.value)} placeholder="小红书笔记或主页链接" /><button className="btn" disabled={!referenceUrl.trim() || inspirations.length >= 3} onClick={() => void importInspirationUrl()}>读取参考链接</button></div>
            <div style={S.inspirationGrid}>{inspirations.map(x => <div key={x.id} style={S.inspirationItem}>{x.url && <img src={x.url} alt={x.title} style={S.inspirationImg} />}<button className="btn btn-sm" onClick={() => void detachInspiration(x.id)}>移除</button></div>)}</div>
            {!!inspirations.length && <div style={S.row}>{([['composition', '构图'], ['color', '色彩'], ['light', '光线'], ['style', '摄影质感']] as [InspirationFocus, string][]).map(([value, label]) => <label key={value}><input type="checkbox" checked={inspirationFocus.includes(value)} onChange={() => toggleFocus(value)} /> {label}</label>)}</div>}
            <div style={S.brandBox}><label><input type="checkbox" checked={useLogo} disabled={!brand.logo} onChange={e => setUseLogo(e.target.checked)} /> 品牌标志</label>{QR.map(q => <label key={q.id}><input type="checkbox" checked={qrs.includes(q.id)} disabled={!brand.qr[q.id]} onChange={e => setQrs(e.target.checked ? [...qrs, q.id] : qrs.filter(x => x !== q.id))} /> {q.label}</label>)}<label><input type="checkbox" checked={useSite} disabled={!brand.website} onChange={e => setUseSite(e.target.checked)} /> 网站</label></div>
          </details>
        </fieldset>
        {pages.length ? <p className="mute">已有页面策划，本套可继续逐页编辑。版面、语言和整套需求请在新内容中更改。</p> : <div style={S.next}><button className="btn btn-primary" disabled={!specId || !targetLanguage || !creativeIntent.trim() || !brief.trim() || busy !== null} onClick={makePlan}>{busy === 'plan' ? '正在策划…' : '生成逐页策划'}</button></div>}
      </>}
      {step === 2 && <>
        {unconfirmed > 0 && !processing && <div className="alert alert-warn"><strong>还有 {unconfirmed} 页策划待审核</strong><p>逐页核对文字与背景，点击“确认本页”会自动保存状态。全部确认后点击“开始生成整套图片”，生成完成后自动变为“已完成”。</p><button className="btn btn-sm" onClick={()=>{const next=pages.find(p=>!p.image_url&&!p.brand_layout.editor?.planConfirmed);if(next)setSelectedPage(next.id)}}>前往第一张待审核页面</button></div>}
        <div className="story-phase-header"><div><span className="story-eyebrow">{processing ? '后台处理中' : done === 0 ? '逐页审核' : '成品工作台'}</span><h2>{processing ? '正在制作这套图文' : done === 0 ? '先把每一页想清楚' : '让每一页更合适'}</h2><p>{processing ? '后台正在制作，可以离开页面后再回来查看。下方显示每页实际进度。' : reviewing ? '核对每页内容与画面，选择图片来源。全部确认后，再开始生成。' : '查看成品，满意就导出；不满意的页面可以保留底图改字，或对话修正后重新生成。'}</p></div><div className="story-count"><strong>{reviewing ? pages.length - unconfirmed : done}</strong><span>/ {pages.length} 页{reviewing ? '已确认' : '已完成'}</span></div></div>
        <div className="story-toolbar">{(waiting > 0 || processing) && <button className="btn btn-primary" disabled={busy !== null || processing || frozen || (!waiting && !dirtyCount) || unconfirmed > 0} onClick={generateWaiting}>{processing ? `正在制作 · ${overall}%` : done === 0 ? `开始生成整套图片（${pages.length - unconfirmed}/${pages.length} 页已确认）` : '生成待完成页面'}</button>}<span className="mute">{done}/{pages.length} 页完成{processing ? ' · 后台处理中，可以离开页面' : ''}{unconfirmed > 0 && !processing ? ` · 还需确认 ${unconfirmed} 页` : ''}{dirtyCount ? ` · ${dirtyCount} 页修改待保存` : ''}</span></div>
        {processing && <div style={S.progress}><div style={{ ...S.progressIn, width: `${overall}%` }} /></div>}
        <div className="story-page-strip">{pages.map(p => <button key={p.id} aria-pressed={currentPage?.id === p.id} disabled={busy !== null} className={currentPage?.id === p.id ? 'selected' : ''} onClick={() => setSelectedPage(p.id)}>{p.image_url && <img loading="lazy" src={p.image_url} alt="" />}<span>第 {p.page_no} 页</span><strong className="story-page-title">{p.title}</strong><span>{dirtyPages.current.has(p.id) ? '修改未保存' : !p.image_url && p.status === 'draft' && p.brand_layout.editor?.planConfirmed ? '已确认' : p.status === 'running' && p.brand_layout.editor?.renderMode === 'compose' ? '正在更新排版' : STATUS[p.status] ?? p.status}</span></button>)}</div>
        {currentPage && <><StoryPageEditor language={targetLanguage} canvas={{ width: spec?.width ?? 1080, height: spec?.height ?? 1440 }} editing={dirtyPages.current.has(currentPage.id)} contentId={id} confirm={() => void confirmPlan(currentPage)} timing={timing} page={currentPage} disabled={busy !== null || processing || frozen} update={patch => editPage(currentPage.id, patch)} render={mode => void renderPage(currentPage, mode)} upload={file => uploadPageReference(currentPage, file)} enlarge={setLightbox} />{currentPage.image_url && <div className="story-toolbar"><button className="btn" disabled={busy !== null || processing || frozen || !dirtyPages.current.has(currentPage.id)} onClick={() => void saveDraft(currentPage)}>暂存修改（不更新成品）</button></div>}</>}
        {done > 0 && <div style={{ marginTop: 24, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
          <b>发布正文</b><p className="mute">正文独立于图上文字。换图或改了画面内容后，请核对正文是否一致。</p>
          <button className="btn" disabled={busy !== null || processing || done !== pages.length || !!dirtyCount || frozen} onClick={makeCaption}>{busy === 'caption' ? '正在写正文…' : masterCaption ? '根据当前图片重新写正文' : '根据图片生成正文'}</button>
          <textarea className="input" rows={9} style={{ marginTop: 10, lineHeight: 1.75 }} disabled={busy !== null || frozen} value={masterCaption} onChange={e => { setMasterDirty(true); setMasterCaption(e.target.value) }} placeholder="也可以直接填写和修改发布正文" />
          <input className="input" style={{ marginTop: 8 }} disabled={busy !== null || frozen} value={masterTags.join(' ')} onChange={e => { setMasterDirty(true); setMasterTags(e.target.value.split(/[\s,#]+/).filter(Boolean)) }} placeholder="话题标签，用空格分隔" />
          <div className="story-toolbar"><button className="btn" disabled={busy !== null || frozen || !masterCaption.trim()} onClick={saveCaption}>保存正文修改</button></div>
        </div>}
        <div style={S.next}><button className="btn btn-primary" disabled={!canOpenStep(3) || busy !== null} onClick={() => setStep(3)}>下一步：导出或发布</button></div>
      </>}
      {step === 3 && <>
        <p style={S.hint}>核对整套图片和各账号正文后，再导出或建立任务。建立任务后版本将锁定。</p>
        <div style={S.reviewGrid}>{pages.map(p => <button key={p.id} style={S.imgBtn} onClick={() => p.image_url && setLightbox(p.image_url)}>{p.image_url && <img loading="lazy" decoding="async" src={p.image_url} alt={`第 ${p.page_no} 页成品`} style={S.reviewImg} />}</button>)}</div>
        <div style={S.row}>{availableAccounts.map(a => <button key={a.id} disabled={busy !== null || frozen} style={{ ...S.chip, ...(targetAccountIds.includes(a.id) ? S.chipOn : {}) }} onClick={() => void toggleAccount(a.id)}>{a.name}</button>)}</div>
        {!availableAccounts.length && <p>没有尺寸和语言匹配的账号，请先配置账号。</p>}
        {!frozen && <button className="btn" disabled={busy !== null || !targetAccountIds.length || !masterCaption.trim()} onClick={prepareAccounts}>生成各账号正文供审核</button>}
        {targetAccountIds.map(aid => <label key={aid} style={{ ...S.field, marginTop: 16 }}><b>{availableAccounts.find(a => a.id === aid)?.name} · 发布正文</b><textarea aria-label={`${availableAccounts.find(a => a.id === aid)?.name} · 发布正文`} className="input" rows={7} disabled={busy !== null || frozen} value={accountDrafts[aid]?.caption ?? ''} onChange={event => { setAccountDirty(true); setAccountDrafts(xs => ({ ...xs, [aid]: { caption: event.target.value, hashtags: xs[aid]?.hashtags ?? [] } })) }} placeholder="先生成账号正文，也可以直接填写" /><input className="input" disabled={busy !== null || frozen} value={(accountDrafts[aid]?.hashtags ?? []).join(' ')} onChange={event => { setAccountDirty(true); setAccountDrafts(xs => ({ ...xs, [aid]: { caption: xs[aid]?.caption ?? '', hashtags: event.target.value.split(/[\s,#]+/).filter(Boolean) } })) }} placeholder="话题标签，用空格分隔" /></label>)}
        {!frozen && <div className="story-toolbar"><button className="btn" disabled={busy !== null || !targetAccountIds.length} onClick={saveAccounts}>保存账号正文</button></div>}
        <div style={S.next}>
          <button className="btn" disabled={busy !== null || accountDirty || !masterCaption.trim()} onClick={async () => { setBusy('export'); try { if (await persistMaster()) window.location.assign(`/api/content/${id}/export`) } catch { setMsg({ ok: false, text: '正文保存失败，请重试' }) } finally { setBusy(null) } }}>下载整套图文包</button>
          {!frozen && <button className="btn btn-primary" disabled={busy !== null || !targetAccountIds.length || !masterCaption.trim() || targetAccountIds.some(aid => !accountDrafts[aid]?.caption.trim())} onClick={publish}>保存审核正文并建立发布任务</button>}
          <a className="btn" href={`/publish?content_id=${encodeURIComponent(id)}`}>查看发布任务</a>
        </div>
      </>}
    </div>
    {lightbox && <div style={S.lightbox} onClick={() => setLightbox(null)}><img src={lightbox} alt="预览大图" style={S.lightImg} /></div>}
  </div>
}

const S: Record<string, React.CSSProperties> = {
  rail: { display: 'flex', gap: 5, marginBottom: 14, overflowX: 'auto' },
  step: { borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', background: 'var(--panel)', borderRadius: 7, padding: '7px 10px', display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap', cursor: 'pointer', fontSize: 11.5 },
  stepOn: { borderColor: 'var(--accent)', color: 'var(--accent)', fontWeight: 700 }, stepOff: { opacity: .42, cursor: 'not-allowed' }, stepNo: { width: 18, height: 18, borderRadius: 20, background: 'var(--bg)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10 },
  panel: { background: 'var(--panel)', borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', borderRadius: 10, padding: 18 }, head: { display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: 12, marginBottom: 14 },
  hint: { background: 'var(--bg)', borderRadius: 7, padding: 11, fontSize: 12.5, lineHeight: 1.7, color: 'var(--mute)' }, specGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(125px,1fr))', gap: 9, margin: '14px 0' },
  spec: { borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', background: 'var(--bg)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, cursor: 'pointer' }, specOn: { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent)' },
  paper: { display: 'block', height: 38, maxWidth: 58, background: '#dfe7e5', borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)' }, row: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  chip: { borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', background: 'var(--bg)', borderRadius: 20, padding: '6px 11px', cursor: 'pointer' }, chipOn: { background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' },
  next: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 18, paddingTop: 13, borderTop: '1px solid var(--line)' }, brandBox: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 13, marginTop: 12, padding: 12, borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', borderRadius: 8, fontSize: 12 },
  inspirationBox: { marginTop: 12, padding: 12, borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', borderRadius: 8, fontSize: 12, background: 'var(--bg)' }, inspirationHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }, referenceUrlRow: { display: 'flex', alignItems: 'center', gap: 7, marginTop: 10, flexWrap: 'wrap' }, inspirationGrid: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 9, marginTop: 10 }, inspirationItem: { width: 116, display: 'flex', flexDirection: 'column', gap: 5 }, inspirationImg: { width: 116, height: 86, objectFit: 'cover', borderRadius: 6 },
  pageList: { display: 'flex', flexDirection: 'column', gap: 10 }, pageCard: { borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', borderRadius: 8, overflow: 'hidden' }, pageTop: { display: 'flex', gap: 9, alignItems: 'center', padding: 10, background: 'var(--bg)' }, num: { width: 26, height: 26, borderRadius: 20, background: 'var(--accent)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11 },
  pageBody: { display: 'flex', gap: 14, padding: 12, alignItems: 'flex-start' }, ref: { width: 132, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--mute)', fontSize: 11 }, refImg: { width: 132, height: 118, objectFit: 'cover', borderRadius: 6 },
  modeChoice: { display: 'flex', alignItems: 'flex-start', gap: 4, lineHeight: 1.35, color: 'var(--ink)' },
  editor: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 11 }, copyGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 9 }, brandControls: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,220px))', gap: 9 }, promptGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 9, paddingTop: 9, borderTop: '1px solid var(--line)' }, wideField: { gridColumn: '1 / -1' }, field: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }, label: { fontSize: 11.5, fontWeight: 700, color: 'var(--ink)' },
  progress: { height: 10, background: 'var(--bg)', borderRadius: 10, overflow: 'hidden', margin: '16px 0 6px' }, progressIn: { height: '100%', background: 'var(--accent)', transition: 'width .35s' }, job: { display: 'flex', alignItems: 'center', gap: 10, padding: 9, borderBottom: '1px solid var(--line)', fontSize: 12 },
  reviewGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 10 }, review: { borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--line)', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }, imgBtn: { border: 0, padding: 0, background: 'var(--bg)', minHeight: 180, cursor: 'zoom-in' }, reviewImg: { width: '100%', height: 220, objectFit: 'contain' },
  lightbox: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.88)', zIndex: 99, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }, lightImg: { maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain' },
  empty: { border: '1px dashed var(--line)', borderRadius: 8, padding: 20, textAlign: 'center', color: 'var(--mute)', fontSize: 12.5 },
}
