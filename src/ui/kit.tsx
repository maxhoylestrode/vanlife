import { useEffect, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Btn({
  active,
  variant = 'ghost',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; variant?: 'ghost' | 'solid' | 'danger' }) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors select-none disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'ghost' &&
          (active ? 'bg-accent/15 text-accent' : 'text-ink-soft hover:bg-black/5 hover:text-ink'),
        variant === 'solid' && 'bg-accent text-white hover:brightness-95',
        variant === 'danger' && 'text-red-600 hover:bg-red-50',
        className,
      )}
    />
  )
}

export function Section({
  title,
  children,
  action,
}: {
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="border-b border-line px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold tracking-wider text-ink-soft uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Numeric input that only commits on Enter or blur, so typing "1" on the way to "1200" does not thrash the scene. */
export function NumField({
  label,
  value,
  onCommit,
  min,
  max,
  step = 1,
  unit = 'mm',
  disabled,
  title,
}: {
  label?: string
  value: number
  onCommit: (v: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  disabled?: boolean
  title?: string
}) {
  const shown = String(Math.round(value * 10) / 10)
  const [text, setText] = useState(shown)
  useEffect(() => setText(shown), [shown])
  const commit = () => {
    const n = Number(text)
    if (!Number.isFinite(n) || text.trim() === '') return setText(shown)
    const c = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))
    setText(String(c))
    if (c !== value) onCommit(c)
  }
  return (
    <label className="flex items-center gap-1.5" title={title}>
      {label && <span className="w-4 text-[11px] font-semibold text-ink-soft uppercase">{label}</span>}
      <input
        type="number"
        inputMode="decimal"
        value={text}
        step={step}
        disabled={disabled}
        aria-label={title ?? label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setText(shown)
            ;(e.target as HTMLInputElement).blur()
          }
          e.stopPropagation()
        }}
        className="w-full min-w-0 rounded border border-line bg-white px-1.5 py-1 text-right text-[12px] tabular-nums disabled:bg-black/5"
      />
      <span className="w-5 text-[10px] text-ink-soft">{unit}</span>
    </label>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1 text-[13px]">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-[var(--accent)]"
      />
    </label>
  )
}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onPointerDown={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-label={title}
        onPointerDown={(e) => e.stopPropagation()}
        className={cx(
          'max-h-[88vh] w-full overflow-hidden rounded-xl bg-white shadow-2xl',
          wide ? 'max-w-3xl' : 'max-w-md',
        )}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <Btn onClick={onClose} aria-label="Close">
            Close
          </Btn>
        </div>
        <div className="scroll-thin max-h-[calc(88vh-3.5rem)] overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  )
}

export const fmtMm = (n: number) => `${Math.round(n)} mm`
export const fmtKg = (n: number) => `${n.toFixed(n < 10 ? 1 : 0)} kg`
