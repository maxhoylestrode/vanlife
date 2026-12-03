import { describe, expect, it } from 'vitest'
import { assertFormula, evaluate } from './expr'

describe('expression evaluator', () => {
  it('handles precedence and parentheses', () => {
    expect(evaluate('2 + 3 * 4', {})).toBe(14)
    expect(evaluate('(2 + 3) * 4', {})).toBe(20)
    expect(evaluate('-2 * -3', {})).toBe(6)
    expect(evaluate('10 - 4 - 3', {})).toBe(3)
  })
  it('uses variables and functions', () => {
    expect(evaluate('w*h/1e6', { w: 1000, h: 500 })).toBeCloseTo(0.5)
    expect(evaluate('ceil(w/600)', { w: 1300 })).toBe(3)
    expect(evaluate('max(1, min(5, 3))', {})).toBe(3)
  })
  it('divides by zero safely', () => {
    expect(evaluate('1/0', {})).toBe(0)
  })
  it('rejects unknown names and bad syntax', () => {
    expect(() => evaluate('nope + 1', {})).toThrow(/Unknown variable/)
    expect(() => evaluate('evil(1)', {})).toThrow(/Unknown function/)
    expect(() => assertFormula('1 +')).toThrow()
    expect(() => assertFormula('1 $ 2')).toThrow(/Unexpected character/)
    expect(() => assertFormula('(1 + 2')).toThrow()
  })
  it('cannot reach JavaScript globals', () => {
    expect(() => evaluate('constructor', {})).toThrow()
    expect(() => evaluate('process.exit(1)', {})).toThrow()
  })
})
