import { useUI } from '@/store/ui'
import type { RightTab } from '@/store/ui'
import { PropertiesTab } from './Properties'
import { SummaryTab, SurfacesTab, WarningsTab, useWarnings } from './Panels'
import { cx } from './kit'

export function RightPanel() {
  const tab = useUI((s) => s.rightTab)
  const setTab = useUI((s) => s.setRightTab)
  const warnings = useWarnings()
  const count = warnings.filter((w) => !w.dismissed).length
  const tabs: { id: RightTab; label: string }[] = [
    { id: 'properties', label: 'Properties' },
    { id: 'warnings', label: count ? `Warn ${count}` : 'Warnings' },
    { id: 'summary', label: 'Summary' },
    { id: 'surfaces', label: 'Surfaces' },
  ]
  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-line bg-white" aria-label="Inspector">
      <div role="tablist" className="flex border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cx(
              'flex-1 whitespace-nowrap border-b-2 px-1 py-2.5 text-[12px] font-medium',
              tab === t.id ? 'border-accent text-ink' : 'border-transparent text-ink-soft hover:text-ink',
              t.id === 'warnings' && count > 0 && tab !== t.id && 'text-amber-700',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto" role="tabpanel">
        {tab === 'properties' && <PropertiesTab />}
        {tab === 'warnings' && <WarningsTab />}
        {tab === 'summary' && <SummaryTab />}
        {tab === 'surfaces' && <SurfacesTab />}
      </div>
    </aside>
  )
}
