'use client'

import { COPY_VOICES, type CopyVoice } from '@/lib/ai/copy-voice'
import './copy-voice-picker.css'

export default function CopyVoicePicker({ value, onChange, disabled = false }: {
  value: CopyVoice; onChange: (value: CopyVoice) => void; disabled?: boolean
}) {
  return <fieldset className="copy-voice-picker" disabled={disabled}>
    <legend>这篇怎么说</legend>
    <p>先从原文提炼，再选择表达方式。图上短句与正文沿用同一方向，不套固定句子。已有文稿需重新生成，才会应用新方向。</p>
    <div className="copy-voice-grid">{COPY_VOICES.map(voice => <button type="button" key={voice.id}
      aria-pressed={value === voice.id} onClick={() => onChange(voice.id)}>
      <strong>{voice.name}</strong><span>{voice.note}</span>
    </button>)}</div>
  </fieldset>
}
