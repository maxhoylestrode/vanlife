import { jsPDF } from 'jspdf'
import { catalog } from '@/data/catalog'
import { buildBom, categoryLabel, formatGBP } from '@/lib/bom'
import { projectTotals, surfaceLines } from '@/lib/mass-cost'
import { getProject } from '@/store/project'
import { useUI } from '@/store/ui'
import { viewportApi } from '@/scene/Viewport'
import { safeFilename } from '@/store/persist'

const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(r.result as string)
    r.onerror = () => rej(r.error)
    r.readAsDataURL(b)
  })

/** One page of summary and picture, then the line items. Plain jsPDF, no server. */
export async function exportQuotePdf() {
  const project = getProject()
  const van = catalog.vans[project.vanId]
  const { brandName, brandAccent } = useUI.getState().settings
  const accent = hex(brandAccent)
  const bom = buildBom(project, catalog)
  const totals = projectTotals(project, catalog)
  const surf = surfaceLines(project, catalog)

  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const W = 210
  const M = 16
  let y = M

  doc.setFillColor(...accent)
  doc.rect(0, 0, W, 4, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(20)
  doc.setTextColor(30, 36, 48)
  y += 8
  doc.text(brandName, M, y)
  doc.setFontSize(11)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(90, 98, 115)
  doc.text(`Quote  ·  ${new Date().toLocaleDateString('en-GB')}`, W - M, y, { align: 'right' })
  y += 9
  doc.setFontSize(14)
  doc.setTextColor(30, 36, 48)
  doc.setFont('helvetica', 'bold')
  doc.text(project.name, M, y)
  y += 6
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.setTextColor(90, 98, 115)
  if (project.customer) {
    doc.text(`Prepared for ${project.customer}`, M, y)
    y += 5
  }
  doc.text(`Base vehicle: ${van?.name ?? project.vanId}`, M, y)
  y += 6

  try {
    const blob = await viewportApi.screenshot()
    if (blob) {
      const img = await blobToDataUrl(blob)
      const props = doc.getImageProperties(img)
      // Fit inside the page width and a 95 mm band without stretching.
      const maxW = W - 2 * M
      const maxH = 95
      const scale = Math.min(maxW / props.width, maxH / props.height)
      const iw = props.width * scale
      const ih = props.height * scale
      doc.addImage(img, 'PNG', M + (maxW - iw) / 2, y, iw, ih, undefined, 'FAST')
      y += ih + 6
    }
  } catch {
    /* a missing picture should not stop the quote */
  }

  doc.setTextColor(30, 36, 48)
  const row = (cols: string[], bold = false) => {
    if (y > 275) {
      doc.addPage()
      y = M
    }
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(9.5)
    doc.text(cols[0] ?? '', M, y)
    doc.text(cols[1] ?? '', M + 100, y)
    doc.text(cols[2] ?? '', W - M - 28, y, { align: 'right' })
    doc.text(cols[3] ?? '', W - M, y, { align: 'right' })
    y += 5.2
  }
  const rule = () => {
    doc.setDrawColor(220, 224, 230)
    doc.line(M, y - 3.6, W - M, y - 3.6)
  }

  const cats = new Map<string, typeof bom>()
  for (const l of bom) cats.set(l.category, [...(cats.get(l.category) ?? []), l])
  row(['Item', 'Size (mm)', 'Qty', 'Price'], true)
  rule()
  for (const [c, lines] of cats) {
    y += 1.5
    doc.setTextColor(...accent)
    row([categoryLabel(c).toUpperCase()], true)
    doc.setTextColor(30, 36, 48)
    for (const l of lines) row([l.name.slice(0, 48), l.dims, String(l.qty), formatGBP(l.cost)])
  }
  if (surf.length) {
    y += 1.5
    doc.setTextColor(...accent)
    row(['SURFACE FINISHES'], true)
    doc.setTextColor(30, 36, 48)
    for (const s of surf)
      row([
        `${s.surface.replace('_', ' ')} ${s.kind}, ${catalog.materials[s.materialId]?.name ?? s.materialId}`,
        `${s.thicknessMm} thick`,
        `${s.areaM2.toFixed(1)} m2`,
        formatGBP(s.cost),
      ])
  }
  y += 3
  rule()
  y += 1
  row(['Total (materials, estimate)', '', '', formatGBP(totals.cost)], true)
  row(['Added weight', '', '', `${totals.massKg.toFixed(0)} kg of ${van?.payloadKg ?? '?'} kg payload`])

  y += 4
  doc.setFontSize(8)
  doc.setTextColor(120, 128, 142)
  const note =
    'Prices are guide prices for materials and bought-in parts only. They exclude labour, VAT, delivery and anything not shown. Weights are estimates from material densities and do not include water, gas, passengers or gear. Check axle and payload limits against the vehicle plate before building.'
  doc.text(doc.splitTextToSize(note, W - 2 * M), M, y)

  doc.save(`${safeFilename(project.name)}-quote.pdf`)
}
