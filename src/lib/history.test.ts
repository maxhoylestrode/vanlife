import { describe, expect, it } from 'vitest'
import { canRedo, canUndo, createHistory, pushHistory, redoHistory, undoHistory } from './history'

describe('history', () => {
  it('undoes and redoes', () => {
    let h = createHistory(1)
    h = pushHistory(h, 2)
    h = pushHistory(h, 3)
    expect(h.present).toBe(3)
    h = undoHistory(h)
    expect(h.present).toBe(2)
    expect(canRedo(h)).toBe(true)
    h = redoHistory(h)
    expect(h.present).toBe(3)
    expect(canRedo(h)).toBe(false)
  })
  it('drops redo after a new action', () => {
    let h = pushHistory(pushHistory(createHistory(1), 2), 3)
    h = undoHistory(h)
    h = pushHistory(h, 9)
    expect(h.future).toEqual([])
    expect(h.past).toEqual([1, 2])
  })
  it('ignores no-op pushes and respects the cap', () => {
    const obj = {}
    expect(pushHistory(createHistory(obj), obj).past).toHaveLength(0)
    let h = createHistory(0)
    for (let i = 1; i <= 10; i++) h = pushHistory(h, i, 5)
    expect(h.past).toHaveLength(5)
    expect(canUndo(h)).toBe(true)
  })
  it('undo on empty history is a no-op', () => {
    const h = createHistory(1)
    expect(undoHistory(h)).toBe(h)
    expect(redoHistory(h)).toBe(h)
  })
})
