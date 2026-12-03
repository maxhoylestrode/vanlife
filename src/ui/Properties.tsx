import { useMemo } from 'react'
import { catalog } from '@/data/catalog'
import { useProject, useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import { itemDisplayName } from '@/lib/bom'
import { itemCost, itemMassKg } from '@/lib/mass-cost'
import { mapItems, patchItem } from '@/lib/ops'
import { itemAABB } from '@/lib/geometry'
import { gapsToShell, neighbourGaps } from '@/snapping/measure'
import type { Cutout, Face, MaterialGroup, PlacedItem } from '@/lib/types'
import { formatGBP } from '@/lib/bom'
import {
  deleteSelection,
  duplicateSelection,
  groupSelection,
  mirrorSelection,
  renameItem,
  rotateSelection,
  selectedWithGroups,
  toggleHidden,
  toggleLock,
  ungroupSelection,
} from '@/tools/actions'
import { Btn, NumField, Section, fmtKg, fmtMm } from './kit'

const apply = (fn: Parameters<ReturnType<typeof useProjectStore.getState>['apply']>[0]) =>
  useProjectStore.getState().apply(fn)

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

export function MaterialSelect({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (id: string) => void
  label: string
}) {
  const groups = useMemo(() => {
    const m = new Map<MaterialGroup, (typeof catalog.materials)[string][]>()
    for (const mat of Object.values(catalog.materials)) m.set(mat.group, [...(m.get(mat.group) ?? []), mat])
    return [...m]
  }, [])
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => e.stopPropagation()}
      className="w-full rounded border border-line bg-white px-1.5 py-1 text-[12px]"
    >
      {groups.map(([g, list]) => (
        <optgroup key={g} label={GROUP_LABEL[g]}>
          {list.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

function Swatch({ id, tint }: { id: string; tint?: string }) {
  const m = catalog.materials[id]
  return (
    <span
      className="inline-block h-4 w-4 shrink-0 rounded border border-black/10"
      style={{ background: tint ?? m?.baseColor ?? '#ccc' }}
    />
  )
}

const FACES: Face[] = ['y+', 'z+', 'x+']

function CutoutEditor({ item }: { item: PlacedItem }) {
  const cuts = item.cutouts ?? []
  const set = (next: Cutout[]) =>
    apply((p) => mapItems(p, [item.id], (i) => ({ ...i, cutouts: next.length ? next : undefined })))
  const face = (cuts[0]?.face ?? 'y+') as Face
  return (
    <Section
      title="Cutouts"
      action={
        <Btn
          onClick={() => set([...cuts, { face, u: 0, v: 0, w: 200, h: 200 }])}
          title="Rectangular cutouts only (sink, hob, hatch)"
        >
          + Add
        </Btn>
      }
    >
      {!cuts.length && (
        <p className="text-ink-soft">Rectangular holes through the panel, for a sink or hob.</p>
      )}
      {cuts.length > 0 && (
        <label className="mb-2 flex items-center gap-2 text-[12px]">
          Cut through
          <select
            value={face}
            onChange={(e) => set(cuts.map((c) => ({ ...c, face: e.target.value as Face })))}
            className="rounded border border-line bg-white px-1 py-0.5"
          >
            {FACES.map((f) => (
              <option key={f} value={f}>
                {f === 'y+' ? 'top' : f === 'z+' ? 'front' : 'side'}
              </option>
            ))}
          </select>
        </label>
      )}
      {cuts.map((c, i) => {
        const upd = (patch: Partial<Cutout>) => set(cuts.map((x, j) => (j === i ? { ...x, ...patch } : x)))
        return (
          <div key={i} className="mb-2 grid grid-cols-2 gap-x-2 gap-y-1 rounded-md bg-black/[0.03] p-2">
            <NumField label="u" title="Offset across" value={c.u} onCommit={(v) => upd({ u: v })} />
            <NumField label="v" title="Offset along" value={c.v} onCommit={(v) => upd({ v })} />
            <NumField label="w" title="Width" value={c.w} min={10} onCommit={(v) => upd({ w: v })} />
            <NumField label="h" title="Height" value={c.h} min={10} onCommit={(v) => upd({ h: v })} />
            <Btn
              variant="danger"
              className="col-span-2 !py-0.5"
              onClick={() => set(cuts.filter((_, j) => j !== i))}
            >
              Remove
            </Btn>
          </div>
        )
      })}
    </Section>
  )
}

function SingleItem({ id }: { id: string }) {
  const item = useProject((p) => p.items.find((i) => i.id === id))
  const project = useProject((p) => p)
  const quality = useUI((s) => s.settings.textureQuality)
  void quality
  if (!item) return null
  const part = item.partId ? catalog.parts[item.partId] : undefined
  const van = catalog.vans[project.vanId]
  const set = (patch: Partial<PlacedItem>) => apply((p) => patchItem(p, id, patch))
  const setSize = (axis: 'x' | 'y' | 'z', v: number) => {
    // Keep the underside where it is when the height changes; other axes grow about the centre.
    const size = { ...item.size, [axis]: v }
    const position = { ...item.position }
    if (axis === 'y') position.y = item.position.y - item.size.y / 2 + v / 2
    set({ size, position })
  }
  const setPos = (axis: 'x' | 'y' | 'z', v: number) => set({ position: { ...item.position, [axis]: v } })
  const range = (axis: 'x' | 'y' | 'z') => (part ? part.dims[axis] : { min: 10, max: 6000, step: 10 })
  const box = itemAABB(item)
  const gaps = van ? gapsToShell(van, box) : null
  const neigh = neighbourGaps(item, project.items)
  const slots = part ? part.materialSlots : [{ slot: 'body', label: 'Material', default: 'plywood' }]
  const canCut = item.kind === 'box' || part?.acceptsCutouts
  const locked = !!item.locked

  return (
    <>
      <Section title={part ? part.name : item.kind === 'extrusion' ? 'Custom footprint unit' : 'Custom box'}>
        <input
          aria-label="Item name"
          placeholder="Rename (e.g. Kitchen run)"
          defaultValue={item.label ?? ''}
          key={item.id + (item.label ?? '')}
          onBlur={(e) => e.target.value !== (item.label ?? '') && renameItem(id, e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          className="mb-2 w-full rounded border border-line px-2 py-1"
        />
        <div className="flex flex-wrap gap-1">
          <Btn onClick={() => rotateSelection(90)} title="Rotate 90 (R)">
            Rotate
          </Btn>
          <Btn onClick={mirrorSelection} title="Mirror across the centre line (X)">
            Mirror
          </Btn>
          <Btn onClick={duplicateSelection} title="Duplicate (Ctrl+D)">
            Duplicate
          </Btn>
          <Btn active={locked} onClick={toggleLock} title="Lock (L)">
            {locked ? 'Locked' : 'Lock'}
          </Btn>
          <Btn onClick={() => toggleHidden()} title="Hide (H)">
            Hide
          </Btn>
          <Btn variant="danger" onClick={deleteSelection} disabled={locked} title="Delete (Del)">
            Delete
          </Btn>
        </div>
      </Section>

      <Section title="Position (centre)">
        <div className="grid grid-cols-1 gap-1">
          {(['x', 'y', 'z'] as const).map((a) => (
            <NumField
              key={a}
              label={a}
              title={`Position ${a}`}
              value={item.position[a]}
              disabled={locked}
              onCommit={(v) => setPos(a, v)}
            />
          ))}
          <NumField
            label="r"
            title="Rotation"
            unit="deg"
            value={item.yaw}
            min={0}
            max={359.9}
            disabled={locked}
            onCommit={(v) => set({ yaw: v })}
          />
        </div>
      </Section>

      <Section title="Size">
        <div className="grid grid-cols-1 gap-1">
          {(['x', 'y', 'z'] as const).map((a) => {
            const r = range(a)
            return (
              <NumField
                key={a}
                label={a === 'x' ? 'w' : a === 'y' ? 'h' : 'd'}
                title={`Size ${a === 'x' ? 'width' : a === 'y' ? 'height' : 'depth'}`}
                value={item.size[a]}
                min={r.min}
                max={r.max}
                step={r.step}
                disabled={locked || (item.kind === 'extrusion' && a !== 'y')}
                onCommit={(v) => setSize(a, v)}
              />
            )
          })}
        </div>
        {item.kind === 'extrusion' && (
          <p className="mt-1 text-[11px] text-ink-soft">
            Drag the corner and edge handles in the top view to reshape the footprint.
          </p>
        )}
        <p className="mt-1 text-[11px] text-ink-soft">
          {formatGBP(itemCost(item, catalog))} · {fmtKg(itemMassKg(item, catalog))}
        </p>
      </Section>

      <Section title="Materials">
        {slots.map((s) => {
          const ref = item.materials[s.slot] ?? { id: s.default }
          const setRef = (patch: Partial<typeof ref>) =>
            set({ materials: { ...item.materials, [s.slot]: { ...ref, ...patch } } })
          return (
            <div key={s.slot} className="mb-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium">
                <Swatch id={ref.id} tint={ref.tint} />
                {s.label}
              </div>
              <MaterialSelect
                label={`${s.label} material`}
                value={ref.id}
                onChange={(mid) => setRef({ id: mid })}
              />
              <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-soft">
                <label className="flex items-center gap-1">
                  Tint
                  <input
                    type="color"
                    aria-label={`${s.label} tint`}
                    value={ref.tint ?? catalog.materials[ref.id]?.baseColor ?? '#ffffff'}
                    onChange={(e) => setRef({ tint: e.target.value })}
                    className="h-5 w-7 cursor-pointer rounded border border-line"
                  />
                </label>
                <label className="flex flex-1 items-center gap-1">
                  Scale
                  <input
                    type="range"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={ref.scale ?? 1}
                    aria-label={`${s.label} texture scale`}
                    onChange={(e) => setRef({ scale: Number(e.target.value) })}
                    className="flex-1 accent-[var(--accent)]"
                  />
                </label>
                {(ref.tint || ref.scale) && (
                  <button className="underline" onClick={() => setRef({ tint: undefined, scale: undefined })}>
                    reset
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </Section>

      {canCut && <CutoutEditor item={item} />}

      <Section title="Distances">
        {gaps && (
          <dl className="grid grid-cols-[1fr_auto] gap-y-0.5 text-[12px]">
            {(
              [
                ['To left wall', gaps.left],
                ['To right wall', gaps.right],
                ['To rear doors', gaps.rear],
                ['To cab bulkhead', gaps.front],
                ['Floor to underside', gaps.floor],
                ['Top to roof', gaps.roof],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-soft">{k}</dt>
                <dd className={`text-right tabular-nums ${v < -1 ? 'font-semibold text-red-600' : ''}`}>
                  {fmtMm(v)}
                </dd>
              </div>
            ))}
            {neigh.map((n) => {
              const o = project.items.find((i) => i.id === n.otherId)
              const dirName =
                n.axis === 'z'
                  ? n.dir === 1
                    ? 'toward cab'
                    : 'toward rear'
                  : n.dir === 1
                    ? 'toward left'
                    : 'toward right'
              return (
                <div key={`${n.axis}${n.dir}`} className="contents">
                  <dt className="truncate text-ink-soft">
                    Gap {dirName}
                    {o ? ` (${itemDisplayName(o, catalog)})` : ''}
                  </dt>
                  <dd className="text-right tabular-nums">{fmtMm(n.gap)}</dd>
                </div>
              )
            })}
          </dl>
        )}
      </Section>
    </>
  )
}

export function PropertiesTab() {
  const selection = useUI((s) => s.selection)
  const items = useProject((p) => p.items)
  const sel = selection.filter((id) => items.some((i) => i.id === id))

  if (!sel.length)
    return (
      <div className="p-4 text-ink-soft">
        <p className="mb-2 font-medium text-ink">Nothing selected</p>
        <p>Click an item in the van, or drag a box around several. Pick a part on the left to place it.</p>
        <p className="mt-2">Items: {items.length}</p>
      </div>
    )

  if (sel.length === 1) return <SingleItem id={sel[0] as string} />

  const all = selectedWithGroups()
  return (
    <Section title={`${sel.length} items selected`}>
      <div className="flex flex-wrap gap-1">
        <Btn onClick={groupSelection}>Group</Btn>
        <Btn onClick={ungroupSelection}>Ungroup</Btn>
        <Btn onClick={mirrorSelection}>Mirror</Btn>
        <Btn onClick={() => rotateSelection(90)}>Rotate</Btn>
        <Btn onClick={duplicateSelection}>Duplicate</Btn>
        <Btn onClick={toggleLock}>Lock</Btn>
        <Btn onClick={() => toggleHidden()}>Hide</Btn>
        <Btn variant="danger" onClick={deleteSelection}>
          Delete
        </Btn>
      </div>
      {all.length !== sel.length && (
        <p className="mt-2 text-[11px] text-ink-soft">
          Grouped items move together, so {all.length} items are affected.
        </p>
      )}
    </Section>
  )
}
