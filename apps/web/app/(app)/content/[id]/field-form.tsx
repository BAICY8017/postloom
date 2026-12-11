'use client'

// ============================================================
// 按模板的 field_schema 动态生成表单
//
// 母题增减字段只改数据库里的 field_schema，这里不用动。
// 支持五种字段：text / textarea / lines / group / list
// ============================================================
import React from 'react'

export interface FieldDef {
  key: string
  label: string
  type: 'text' | 'textarea' | 'lines' | 'group' | 'list'
  fields?: FieldDef[]
  item?: string
  max?: number
  min?: number
  hint?: string
  placeholder?: string
}

type Val = Record<string, unknown>

/** 空值模板：新增一条列表项时用，保证结构完整 */
function blank(defs: FieldDef[]): Val {
  const o: Val = {}
  for (const f of defs) {
    o[f.key] = f.type === 'lines' || f.type === 'list' ? [] : f.type === 'group' ? blank(f.fields ?? []) : ''
  }
  return o
}

export function FieldForm({
  defs, value, onChange, depth = 0,
}: {
  defs: FieldDef[]
  value: Val
  onChange: (v: Val) => void
  depth?: number
}) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: depth ? 12 : 18 }}>
      {defs.map((f) => {
        const v = value?.[f.key]

        if (f.type === 'group') {
          return (
            <fieldset key={f.key} style={S.group}>
              <legend style={S.legend}>{f.label}</legend>
              {f.hint && <div style={S.hint}>{f.hint}</div>}
              <FieldForm
                defs={f.fields ?? []}
                value={(v as Val) ?? {}}
                onChange={(nv) => set(f.key, nv)}
                depth={depth + 1}
              />
            </fieldset>
          )
        }

        if (f.type === 'list') {
          const arr = Array.isArray(v) ? v : []
          const isText = !f.fields?.length
          const canAdd = !f.max || arr.length < f.max
          return (
            <fieldset key={f.key} style={S.group}>
              <legend style={S.legend}>
                {f.label}
                <span style={S.count}>{arr.length}{f.max ? ` / ${f.max}` : ''}</span>
              </legend>
              {f.hint && <div style={S.hint}>{f.hint}</div>}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {arr.map((row, i) => (
                  <div key={i} style={S.row}>
                    <div style={S.rowHead}>
                      <span style={S.rowIdx}>{i + 1}</span>
                      <div style={{ flex: 1 }} />
                      <button type="button" style={S.iconBtn} title="上移" disabled={i === 0}
                        onClick={() => {
                          const n = [...arr]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set(f.key, n)
                        }}>↑</button>
                      <button type="button" style={S.iconBtn} title="下移" disabled={i === arr.length - 1}
                        onClick={() => {
                          const n = [...arr]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; set(f.key, n)
                        }}>↓</button>
                      <button type="button" style={{ ...S.iconBtn, color: '#b4442e' }} title="删除"
                        onClick={() => set(f.key, arr.filter((_, j) => j !== i))}>✕</button>
                    </div>
                    {isText ? (
                      <input className="input" value={String(row ?? '')}
                        placeholder={f.placeholder}
                        onChange={(e) => {
                          const n = [...arr]; n[i] = e.target.value; set(f.key, n)
                        }} />
                    ) : (
                      <FieldForm
                        defs={f.fields ?? []}
                        value={(row as Val) ?? {}}
                        onChange={(nv) => { const n = [...arr]; n[i] = nv; set(f.key, n) }}
                        depth={depth + 1}
                      />
                    )}
                  </div>
                ))}
              </div>

              <button type="button" style={S.addBtn} disabled={!canAdd}
                onClick={() => set(f.key, [...arr, isText ? '' : blank(f.fields ?? [])])}>
                + 添加{f.label}
              </button>
            </fieldset>
          )
        }

        // lines：数组化的多行文本。用 textarea 编辑，存的时候按行拆开 ——
        // 渲染器需要数组才能逐行控制字号和行距
        if (f.type === 'lines') {
          const text = Array.isArray(v) ? v.join('\n') : String(v ?? '')
          const over = f.max ? text.split('\n').filter(Boolean).length > f.max : false
          return (
            <div key={f.key}>
              <label style={S.label}>
                {f.label}
                {f.max && <span style={{ ...S.count, color: over ? '#b4442e' : undefined }}>
                  {text.split('\n').filter(Boolean).length} / {f.max} 行
                </span>}
              </label>
              {f.hint && <div style={S.hint}>{f.hint}</div>}
              <textarea
                className="input" rows={2} style={S.textarea}
                placeholder={f.placeholder}
                value={text}
                onChange={(e) => set(f.key, e.target.value.split('\n'))}
              />
            </div>
          )
        }

        const s = String(v ?? '')
        const over = f.max ? s.length > f.max : false
        return (
          <div key={f.key}>
            <label style={S.label}>
              {f.label}
              {f.max && <span style={{ ...S.count, color: over ? '#b4442e' : undefined }}>
                {s.length} / {f.max}
              </span>}
            </label>
            {f.hint && <div style={S.hint}>{f.hint}</div>}
            {f.type === 'textarea' ? (
              <textarea className="input" rows={3} style={S.textarea}
                placeholder={f.placeholder} value={s}
                onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <input className="input" placeholder={f.placeholder} value={s}
                onChange={(e) => set(f.key, e.target.value)} />
            )}
          </div>
        )
      })}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  group: {
    border: '1px solid var(--line)', borderRadius: 8, padding: '14px 14px 16px',
    background: 'var(--bg)',
  },
  legend: { fontSize: 12, fontWeight: 700, padding: '0 6px', display: 'flex', alignItems: 'center', gap: 8 },
  label: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, marginBottom: 5 },
  hint: { fontSize: 11, color: 'var(--mute)', marginBottom: 7, lineHeight: 1.5 },
  count: { fontSize: 11, fontWeight: 400, color: 'var(--mute)' },
  textarea: { resize: 'vertical', lineHeight: 1.6, minHeight: 52 },
  row: { border: '1px solid var(--line)', borderRadius: 7, padding: 10, background: 'var(--panel)' },
  rowHead: { display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8 },
  rowIdx: { fontSize: 11, fontWeight: 700, color: 'var(--mute)' },
  iconBtn: {
    width: 22, height: 22, borderRadius: 4, border: '1px solid var(--line)',
    background: 'var(--panel)', cursor: 'pointer', fontSize: 11, lineHeight: 1,
  },
  addBtn: {
    marginTop: 10, width: '100%', padding: '7px 0', borderRadius: 6,
    border: '1px dashed var(--line)', background: 'transparent',
    color: 'var(--mute)', cursor: 'pointer', fontSize: 12,
  },
}
