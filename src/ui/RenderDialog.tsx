import { useEffect, useRef, useState } from 'react'
import { useUI } from '@/store/ui'
import { Btn, Modal } from './kit'

type Phase = 'idle' | 'loading' | 'running' | 'done' | 'error'

/** Progressive path-traced render. The tracer is a lazy chunk, none of it loads until you press Start. */
export function RenderDialog() {
  const close = () => useUI.getState().set({ renderOpen: false })
  const holder = useRef<HTMLDivElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const save = useRef<(() => Promise<void>) | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [samples, setSamples] = useState(0)
  const [target, setTarget] = useState(200)
  const [msg, setMsg] = useState('')

  useEffect(() => () => stop.current?.(), [])

  const start = async () => {
    setPhase('loading')
    setMsg('')
    try {
      const mod = await import('@/app/pathtrace')
      const run = await mod.startPathTrace({
        container: holder.current as HTMLDivElement,
        targetSamples: target,
        onProgress: (n) => {
          setSamples(n)
          if (n >= target) setPhase('done')
        },
      })
      stop.current = run.stop
      save.current = run.savePng
      setPhase('running')
    } catch (e) {
      setPhase('error')
      setMsg((e as Error).message)
    }
  }

  return (
    <Modal title="Render" onClose={close} wide>
      <p className="mb-3 text-[12px] text-ink-soft">
        A physically based path-traced image of the current view. It starts noisy and cleans up as samples
        build. It needs a decent GPU, on a weak one it will be slow or may not work at all. The lighting uses
        your current preset.
      </p>
      <div
        ref={holder}
        className="relative aspect-video w-full overflow-hidden rounded-lg border border-line bg-black/5"
        data-testid="render-holder"
      />
      <div className="mt-3 flex items-center gap-3">
        <label className="flex items-center gap-1.5 text-[12px]">
          Samples
          <select
            value={target}
            disabled={phase === 'running' || phase === 'loading'}
            onChange={(e) => setTarget(Number(e.target.value))}
            className="rounded border border-line bg-white px-1.5 py-1"
          >
            {[50, 100, 200, 500, 1000].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {phase === 'idle' || phase === 'error' || phase === 'done' ? (
          <Btn variant="solid" onClick={start}>
            {phase === 'idle' ? 'Start render' : 'Render again'}
          </Btn>
        ) : (
          <Btn
            onClick={() => {
              stop.current?.()
              setPhase('done')
            }}
          >
            Stop
          </Btn>
        )}
        <Btn disabled={samples === 0} onClick={() => void save.current?.()}>
          Save PNG
        </Btn>
        <span className="ml-auto text-[12px] tabular-nums text-ink-soft">
          {phase === 'loading' && 'Loading renderer...'}
          {(phase === 'running' || phase === 'done') && `${samples} / ${target} samples`}
        </span>
      </div>
      {msg && <p className="mt-2 text-[12px] text-red-600">Render failed: {msg}</p>}
    </Modal>
  )
}
