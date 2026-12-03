import { useEffect, useMemo, useRef, useState } from 'react'
import { catalog } from '@/data/catalog'
import type { MaterialDef, MaterialGroup } from '@/lib/types'
import { cx } from './kit'

const GROUP_LABEL: Record<MaterialGroup, string> = {
  wood: 'Wood',
  paint: 'Paint',
  metal: 'Metal',
  floor: 'Flooring',
  fabric: 'Fabric',
  insulation: 'Insulation',
  tile: 'Tile',
  rubber: 'Rubber',
}

/** Swatch of a material as it will look: the real texture (multiplied by the tint) or its plain colour. */
export function MaterialSwatch({ id, tint, size = 28 }: { id: string; tint?: string; size?: number }) {
  const m: MaterialDef | undefined = catalog.materials[id]
  const base = import.meta.env.BASE_URL
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded border border-black/15"
      style={{
        width: size,
        height: size,
        backgroundColor: tint ?? m?.baseColor ?? '#cccccc',
        backgroundImage: m?.textureId ? `url(${base}textures/${m.textureId}/diff.jpg)` : undefined,
        backgroundSize: 'cover',
        backgroundBlendMode: tint ? 'multiply' : 'normal',
      }}
    />
  )
}

/**
 * Material browser: a button showing the current material, opening a grid of swatches grouped by type.
 * Thumbnails are the bundled diffuse maps, fetched only when the browser is opened.
 */
export function MaterialSelect({
  value,
  onChange,
  label,
  tint,
}: {
  value: string
  onChange: (id: string) => void
  label: string
  tint?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => {
    const out = new Map<MaterialGroup, MaterialDef[]>()
    for (const mat of Object.values(catalog.materials))
      out.set(mat.group, [...(out.get(mat.group) ?? []), mat])
    return [...out]
  }, [])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open])

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded border border-line bg-white px-1.5 py-1 text-left text-[12px] hover:border-ink-soft"
      >
        <MaterialSwatch id={value} tint={tint} size={22} />
        <span className="min-w-0 flex-1 truncate">{catalog.materials[value]?.name ?? value}</span>
        <span aria-hidden className="text-ink-soft">
          ▾
        </span>
      </button>
      {open && (
        <div
          role="listbox"
          aria-label={`${label} choices`}
          className="scroll-thin absolute left-0 z-30 mt-1 max-h-80 w-72 overflow-y-auto rounded-lg border border-line bg-white p-2 shadow-xl"
        >
          {groups.map(([g, list]) => (
            <div key={g} className="mb-2">
              <div className="mb-1 text-[10px] font-semibold tracking-wider text-ink-soft uppercase">
                {GROUP_LABEL[g]}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {list.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={m.id === value}
                    title={m.name}
                    onClick={() => {
                      onChange(m.id)
                      setOpen(false)
                    }}
                    className={cx(
                      'flex flex-col items-center gap-0.5 rounded p-1 text-[10px] leading-tight hover:bg-black/5',
                      m.id === value && 'bg-accent/15',
                    )}
                  >
                    <MaterialSwatch id={m.id} tint={tint} size={44} />
                    <span className="line-clamp-2 w-full text-center">{m.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
