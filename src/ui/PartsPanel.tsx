import { useMemo, useState } from 'react'
import { catalog } from '@/data/catalog'
import { categoryLabel } from '@/lib/bom'
import { useUI } from '@/store/ui'
import { cx } from './kit'
import type { PartDef } from '@/lib/types'

export function PartsPanel() {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string>('all')
  const placing = useUI((s) => s.placingPartId)
  const startPlacing = useUI((s) => s.startPlacing)

  const parts = useMemo(() => Object.values(catalog.parts), [])
  const cats = useMemo(() => ['all', ...new Set(parts.map((p) => p.category))], [parts])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return parts.filter(
      (p) =>
        (cat === 'all' || p.category === cat) &&
        (!t || `${p.name} ${p.tags.join(' ')} ${p.description}`.toLowerCase().includes(t)),
    )
  }, [parts, q, cat])

  const grouped = new Map<string, PartDef[]>()
  for (const p of shown) grouped.set(p.category, [...(grouped.get(p.category) ?? []), p])

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-white" aria-label="Parts library">
      <div className="space-y-2 border-b border-line p-3">
        <input
          type="search"
          placeholder="Search parts"
          aria-label="Search parts"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          className="w-full rounded-md border border-line px-2.5 py-1.5"
        />
        <div className="flex flex-wrap gap-1">
          {cats.map((c) => (
            <button
              key={c}
              onClick={() => setCat(c)}
              className={cx(
                'rounded-full px-2 py-0.5 text-[11px] font-medium',
                cat === c ? 'bg-accent text-white' : 'bg-black/5 text-ink-soft hover:bg-black/10',
              )}
            >
              {c === 'all' ? 'All' : categoryLabel(c)}
            </button>
          ))}
        </div>
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto p-2">
        {[...grouped].map(([c, list]) => (
          <div key={c} className="mb-3">
            <h4 className="px-1 pb-1 text-[11px] font-semibold tracking-wider text-ink-soft uppercase">
              {categoryLabel(c)}
            </h4>
            {list.map((p) => (
              <button
                key={p.id}
                onClick={() => startPlacing(p.id)}
                title={p.description}
                aria-pressed={placing === p.id}
                className={cx(
                  'mb-1 block w-full rounded-lg border px-2.5 py-2 text-left transition-colors',
                  placing === p.id ? 'border-accent bg-accent/10' : 'border-transparent hover:bg-black/5',
                )}
              >
                <div className="text-[13px] font-medium">{p.name}</div>
                <div className="text-[11px] text-ink-soft">
                  {p.dims.x.default} x {p.dims.y.default} x {p.dims.z.default} mm
                </div>
              </button>
            ))}
          </div>
        ))}
        {!shown.length && <p className="p-2 text-ink-soft">No parts match.</p>}
      </div>
      <p className="border-t border-line p-3 text-[11px] leading-snug text-ink-soft">
        Click a part, then click in the van. R rotates, Esc cancels.
      </p>
    </aside>
  )
}
