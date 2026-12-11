'use client'

import { useEffect, useMemo, useRef } from 'react'
import {
  EditorProvider,
  Preview,
  Timeline,
  createDefaultDemuxerFactory,
  usePlaybackStore,
  useTimelineEngine,
  type Project as ElahProject,
} from '@elah/editor'

interface TimelineAsset { url?: string | null; name: string; type: string }
interface TimelineSegment { media_index: number; seconds: number; title: string; subtitle: string; body: string }

function Transport() {
  const playing = usePlaybackStore((state) => state.isPlaying)
  const toggle = usePlaybackStore((state) => state.togglePlayPause)
  const currentFrame = usePlaybackStore((state) => state.currentFrame)
  return <div style={styles.transport}>
    <button type="button" className="btn btn-sm" onClick={toggle}>{playing ? '暂停' : '播放'}</button>
    <span>{(currentFrame / 30).toFixed(1)} 秒</span>
    <span className="mute">可拖动镜头、拉动两侧调整时长；保存时按整秒写回分镜。</span>
  </div>
}

function Bridge({ assets, plan, format, onChange }: {
  assets: TimelineAsset[]; plan: TimelineSegment[]; format: 'vertical' | 'landscape'
  onChange: (plan: TimelineSegment[]) => void
}) {
  const engine = useTimelineEngine()
  const initialized = useRef(false)
  const demuxerFactory = useRef(createDefaultDemuxerFactory())
  const planRef = useRef(plan)
  planRef.current = plan

  useEffect(() => {
    engine.setStage(format === 'landscape' ? 1920 : 1080, format === 'landscape' ? 1080 : 1920)
  }, [engine, format])

  useEffect(() => {
    if (initialized.current || !plan.length) return
    initialized.current = true
    const project = engine.getProject()
    const track = project.tracks.find((item) => item.kind === 'video')
    if (!track) return
    let startFrame = 0
    engine.batch(() => {
      for (const [index, segment] of plan.entries()) {
        const asset = assets[segment.media_index]
        if (!asset?.url) continue
        engine.addClip({
          trackId: track.id,
          type: asset.type.startsWith('video/') ? 'video' : 'image',
          src: asset.url,
          assetId: String(segment.media_index),
          name: `镜头 ${index + 1}`,
          startFrame,
          durationFrames: segment.seconds * 30,
        })
        startFrame += segment.seconds * 30
      }
    }, '载入审核分镜')

  }, [assets, engine, plan])

  useEffect(() => {
    const changed = (next: ElahProject) => {
      const videoTrack = next.tracks.find((item) => item.kind === 'video')
      if (!videoTrack) return
      const clips = (next.clips[videoTrack.id] ?? []).slice().sort((a, b) => a.startFrame - b.startFrame)
      const previous = planRef.current
      if (!clips.length || clips.length !== previous.length) return
      const nextPlan = clips.map((clip, index) => {
        const originalIndex = Math.max(0, Number(clip.assetId ?? index))
        const original = previous.find((segment) => segment.media_index === originalIndex) ?? previous[index]
        return {
          ...original,
          media_index: originalIndex,
          seconds: Math.min(8, Math.max(3, Math.round(clip.durationFrames / 30))),
        }
      })
      if (nextPlan.some((segment, index) => segment.media_index !== previous[index]?.media_index || segment.seconds !== previous[index]?.seconds)) onChange(nextPlan)
    }
    engine.on('change', changed)
    return () => engine.off('change', changed)
  }, [engine, onChange])

  return <>
    <div style={styles.preview}><Preview demuxerFactory={demuxerFactory.current} style={{ width: '100%', height: '100%' }} /></div>
    <Transport />
    <Timeline fps={30} style={{ height: 210, width: '100%' }} />
  </>
}

export default function ElahTimeline(props: {
  assets: TimelineAsset[]; plan: TimelineSegment[]; format: 'vertical' | 'landscape'
  onChange: (plan: TimelineSegment[]) => void
}) {
  const tracks = useMemo(() => [{ kind: 'video' as const, name: '主画面' }], [])
  const stage = props.format === 'landscape' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }
  return <div className="elah-root" style={styles.root}>
    <EditorProvider fps={30} initialTracks={tracks} stage={stage} defaultTrackHeight={48}>
      <Bridge {...props} />
    </EditorProvider>
  </div>
}

const styles: Record<string, React.CSSProperties> = {
  root: { overflow: 'hidden', border: '1px solid #263739', borderRadius: 12, background: '#0b1112', color: '#eef5f2' },
  preview: { height: 360, minHeight: 240, background: '#080b0c' },
  transport: { minHeight: 42, display: 'flex', alignItems: 'center', gap: 12, padding: '6px 12px', fontSize: 12, borderTop: '1px solid #263739' },
}
