import { useMemo } from 'react'
import { catalog } from '@/data/catalog'
import { useProject, useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import { computeWarnings, WARNING_TITLES } from '@/lib/warnings'
import { buildBom, categoryLabel, formatGBP, itemDisplayName } from '@/lib/bom'
import { buildCutList } from '@/lib/cutlist'
import { projectTotals, surfaceLines } from '@/lib/mass-cost'
import { layerMaterialDefault, removeSurfaceLayer, setSurfaceLayer, uid } from '@/lib/ops'
import { dismissWarning } from '@/tools/actions'
import type { SurfaceId, SurfaceLayer } from '@/lib/types'
import { Btn, NumField, Section, cx, fmtKg } from './kit'
import { MaterialSelect } from './MaterialPicker'
import { exportBomCsv, exportCutListCsv } from '@/app/exports'

export function useWarnings() {
  const project = useProject((p) => p)
  const settings = useUI((s) => s.settings)
  return useMemo(() => computeWarnings(project, catalog, settings), [project, settings])
}

export function WarningsTab() {
  const warnings = useWarnings()
  const select = useUI((s) => s.select)
  const active = warnings.filter((w) => !w.dismissed)
  const dismissed = warnings.filter((w) => w.dismissed)
  const row = (w: (typeof warnings)[number]) => (
    <li key={w.id} className="border-b border-line px-3 py-2.5">
      <div className="flex items-start gap-2">
        <span
          className={cx(
            'mt-1 h-2 w-2 shrink-0 rounded-full',
            w.severity === 'warn' ? 'bg-amber-500' : 'bg-sky-500',
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-semibold">{WARNING_TITLES[w.kind]}</div>
          <p className="text-[12px] text-ink-soft">{w.message}</p>
          <div className="mt-1 flex gap-2 text-[11px]">
            {w.itemIds.length > 0 && (
              <button className="underline" onClick={() => select(w.itemIds)}>
                Select
              </button>
            )}
            {w.itemIds.length > 0 && (
              <button className="underline" onClick={() => dismissWarning(w.itemIds, w.kind, !w.dismissed)}>
                {w.dismissed ? 'Restore' : 'Dismiss'}
              </button>
            )}
          </div>
        </div>
      </div>
    </li>
  )
  return (
    <div>
      {!active.length && (
        <p className="p-4 text-ink-soft">
          No warnings. Warnings never block you, they just point at things that probably will not work.
        </p>
      )}
      <ul>{active.map(row)}</ul>
      {dismissed.length > 0 && (
        <>
          <h4 className="px-3 pt-3 text-[11px] font-semibold tracking-wider text-ink-soft uppercase">
            Dismissed
          </h4>
          <ul className="opacity-60">{dismissed.map(row)}</ul>
        </>
      )}
    </div>
  )
}

export function SummaryTab() {
  const project = useProject((p) => p)
  const van = catalog.vans[project.vanId]
  const bom = useMemo(() => buildBom(project, catalog), [project])
  const totals = useMemo(() => projectTotals(project, catalog), [project])
  const plans = useMemo(
    () => buildCutList(project.items, catalog, (it) => itemDisplayName(it, catalog)),
    [project.items],
  )
  const payload = van?.payloadKg ?? 0
  const frac = payload ? totals.massKg / payload : 0
  const sheetCount = plans.reduce((a, p) => a + p.sheets.length, 0)
  const byCat = new Map<string, typeof bom>()
  for (const l of bom) byCat.set(l.category, [...(byCat.get(l.category) ?? []), l])

  return (
    <div>
      <Section title="Weight and cost">
        <div className="mb-1 flex justify-between text-[12px]">
          <span>
            <b>{fmtKg(totals.massKg)}</b> of {payload} kg payload
          </span>
          <b>{formatGBP(totals.cost)}</b>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-black/10"
          role="progressbar"
          aria-valuenow={Math.round(frac * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Payload used"
        >
          <div
            className={cx('h-full', frac > 1 ? 'bg-red-500' : frac > 0.8 ? 'bg-amber-500' : 'bg-emerald-500')}
            style={{ width: `${Math.min(100, frac * 100)}%` }}
          />
        </div>
        <p className="mt-1 text-[11px] text-ink-soft">
          Build {fmtKg(totals.itemMassKg)} + surface finishes {fmtKg(totals.surfaceMassKg)}. Does not include
          you, water, gas or gear. Prices are rough UK guide prices, check before buying.
        </p>
      </Section>

      <Section title="Bill of materials" action={<Btn onClick={exportBomCsv}>CSV</Btn>}>
        {!bom.length && <p className="text-ink-soft">Nothing placed yet.</p>}
        {[...byCat].map(([c, lines]) => (
          <div key={c} className="mb-2">
            <div className="text-[11px] font-semibold text-ink-soft">{categoryLabel(c)}</div>
            {lines.map((l, i) => (
              <div key={i} className="flex items-baseline gap-2 border-b border-line/60 py-1 text-[12px]">
                <span className="w-5 text-right tabular-nums">{l.qty}x</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{l.name}</span>
                  <span className="block truncate text-[10px] text-ink-soft">{l.dims}</span>
                </span>
                <span className="tabular-nums text-ink-soft">{formatGBP(l.cost)}</span>
              </div>
            ))}
          </div>
        ))}
      </Section>

      <Section
        title={`Cut list${sheetCount ? ` · ${sheetCount} sheet${sheetCount === 1 ? '' : 's'}` : ''}`}
        action={<Btn onClick={exportCutListCsv}>CSV</Btn>}
      >
        {!plans.length && <p className="text-ink-soft">Panel parts will appear here.</p>}
        {plans.map((plan) => (
          <div key={plan.sheet.id} className="mb-3">
            <div className="flex justify-between text-[12px] font-medium">
              <span>{plan.sheet.name}</span>
              <span>
                {plan.sheets.length} sheet{plan.sheets.length === 1 ? '' : 's'} ·{' '}
                {Math.round(plan.utilisation * 100)}% used
              </span>
            </div>
            {plan.splitCount > 0 && (
              <p className="text-[11px] text-amber-700">
                {plan.splitCount} panel(s) are bigger than a sheet and were split in two.
              </p>
            )}
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              {plan.sheets.map((s, i) => (
                <SheetPreview key={i} plan={plan} index={i} sheet={s} />
              ))}
            </div>
            <table className="mt-1.5 w-full text-[11px]">
              <tbody>
                {plan.panels.map((p, i) => (
                  <tr key={i} className="border-b border-line/50">
                    <td className="truncate py-0.5 pr-1">
                      {p.itemLabel}: {p.name}
                    </td>
                    <td className="text-right tabular-nums text-ink-soft whitespace-nowrap">
                      {p.qty}x {Math.round(p.length)} x {Math.round(p.width)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {plans.length > 0 && (
          <p className="text-[10px] text-ink-soft">
            Layout is a simple shelf-packing estimate with a 3 mm saw kerf. It does not consider grain
            direction. Buy a little extra.
          </p>
        )}
      </Section>
    </div>
  )
}

function SheetPreview({
  plan,
  sheet,
  index,
}: {
  plan: ReturnType<typeof buildCutList>[number]
  sheet: ReturnType<typeof buildCutList>[number]['sheets'][number]
  index: number
}) {
  const W = Math.max(plan.sheet.widthMm, plan.sheet.heightMm)
  const H = Math.min(plan.sheet.widthMm, plan.sheet.heightMm)
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full rounded border border-line bg-black/[0.03]"
      role="img"
      aria-label={`Sheet ${index + 1} cutting layout`}
    >
      {sheet.pieces.map((p, i) => (
        <g key={i}>
          <title>{p.label}</title>
          <rect
            x={p.x}
            y={p.y}
            width={p.w}
            height={p.h}
            fill="var(--accent)"
            fillOpacity={0.25}
            stroke="var(--accent)"
            strokeWidth={Math.max(W, H) / 300}
          />
        </g>
      ))}
    </svg>
  )
}

const SURFACES: { id: SurfaceId; label: string }[] = [
  { id: 'floor', label: 'Floor' },
  { id: 'wall_left', label: 'Left wall' },
  { id: 'wall_right', label: 'Right wall' },
  { id: 'roof', label: 'Roof' },
  { id: 'bulkhead', label: 'Cab bulkhead' },
  { id: 'rear_doors', label: 'Rear doors' },
]
const KINDS: { id: SurfaceLayer['kind']; label: string }[] = [
  { id: 'insulation', label: 'Insulation' },
  { id: 'lining', label: 'Lining' },
  { id: 'flooring', label: 'Flooring' },
]

export function SurfacesTab() {
  const project = useProject((p) => p)
  const apply = useProjectStore((s) => s.apply)
  const lines = useMemo(() => surfaceLines(project, catalog), [project])
  return (
    <div>
      <p className="border-b border-line p-3 text-[12px] text-ink-soft">
        Insulation, lining and flooring are applied to the whole surface. Lining and flooring show up in the
        3D view, insulation is hidden behind them but counts for weight and cost.
      </p>
      {SURFACES.map((s) => {
        const layers = project.surfaces[s.id]?.layers ?? []
        return (
          <Section key={s.id} title={s.label}>
            {KINDS.filter((k) => (k.id === 'flooring' ? s.id === 'floor' : true)).map((k) => {
              const layer = layers.find((l) => l.kind === k.id)
              const line = lines.find((l) => l.surface === s.id && l.kind === k.id)
              return (
                <div key={k.id} className="mb-2">
                  <label className="flex items-center justify-between text-[12px]">
                    <span className="font-medium">{k.label}</span>
                    <input
                      type="checkbox"
                      aria-label={`${s.label} ${k.label}`}
                      checked={!!layer}
                      className="h-4 w-4 accent-[var(--accent)]"
                      onChange={(e) =>
                        apply((p) => {
                          if (!e.target.checked) return removeSurfaceLayer(p, s.id, k.id)
                          return setSurfaceLayer(p, s.id, {
                            id: uid(),
                            kind: k.id,
                            ...layerMaterialDefault(k.id, catalog),
                          })
                        })
                      }
                    />
                  </label>
                  {layer && (
                    <div className="mt-1 space-y-1 pl-1">
                      <MaterialSelect
                        label={`${s.label} ${k.label} material`}
                        value={layer.materialId}
                        onChange={(materialId) =>
                          apply((p) => setSurfaceLayer(p, s.id, { ...layer, materialId }))
                        }
                      />
                      <NumField
                        title="Thickness"
                        value={layer.thicknessMm}
                        min={1}
                        max={100}
                        onCommit={(v) => apply((p) => setSurfaceLayer(p, s.id, { ...layer, thicknessMm: v }))}
                      />
                      {line && (
                        <p className="text-[11px] text-ink-soft">
                          {line.areaM2.toFixed(1)} m2 · {fmtKg(line.massKg)} · {formatGBP(line.cost)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </Section>
        )
      })}
    </div>
  )
}
