// Tiny arithmetic expression evaluator for data-driven mass/cost/cut-list formulas.
// Supports numbers, identifiers, + - * / %, unary minus, parentheses, comparisons are not needed.
// Functions: min, max, round, ceil, floor, abs, sqrt. No eval, no Function constructor.

type Token = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string }

const FUNCS: Record<string, (...a: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  round: (a = 0) => Math.round(a),
  ceil: (a = 0) => Math.ceil(a),
  floor: (a = 0) => Math.floor(a),
  abs: (a = 0) => Math.abs(a),
  sqrt: (a = 0) => Math.sqrt(a),
}

function tokenise(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i] as string
    if (/\s/.test(c)) {
      i++
    } else if (/[0-9.]/.test(c)) {
      let j = i
      while (j < src.length && /[0-9.]/.test(src[j] as string)) j++
      // Scientific notation such as 1e6 or 2.5e-3
      if (/[eE]/.test(src[j] ?? '') && /[0-9+-]/.test(src[j + 1] ?? '')) {
        let k = j + 1
        if (/[+-]/.test(src[k] as string)) k++
        if (/[0-9]/.test(src[k] ?? '')) {
          while (k < src.length && /[0-9]/.test(src[k] as string)) k++
          j = k
        }
      }
      const v = Number(src.slice(i, j))
      if (Number.isNaN(v)) throw new Error(`Bad number "${src.slice(i, j)}" in "${src}"`)
      out.push({ t: 'num', v })
      i = j
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j] as string)) j++
      out.push({ t: 'id', v: src.slice(i, j) })
      i = j
    } else if ('+-*/%(),'.includes(c)) {
      out.push({ t: 'op', v: c })
      i++
    } else {
      throw new Error(`Unexpected character "${c}" in "${src}"`)
    }
  }
  return out
}

type Node =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; name: string; args: Node[] }

function parse(src: string): Node {
  const toks = tokenise(src)
  let p = 0
  const peek = () => toks[p]
  const isOp = (v: string) => {
    const t = peek()
    return t !== undefined && t.t === 'op' && t.v === v
  }
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}" in "${src}"`)
    p++
  }
  function expr(): Node {
    let a = term()
    while (isOp('+') || isOp('-')) {
      const op = (toks[p++] as { v: string }).v
      a = { k: 'bin', op, a, b: term() }
    }
    return a
  }
  function term(): Node {
    let a = unary()
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = (toks[p++] as { v: string }).v
      a = { k: 'bin', op, a, b: unary() }
    }
    return a
  }
  function unary(): Node {
    if (isOp('-')) {
      p++
      return { k: 'neg', a: unary() }
    }
    return atom()
  }
  function atom(): Node {
    const t = toks[p++]
    if (!t) throw new Error(`Unexpected end of "${src}"`)
    if (t.t === 'num') return { k: 'num', v: t.v }
    if (t.t === 'id') {
      if (isOp('(')) {
        p++
        const args: Node[] = []
        if (!isOp(')')) {
          args.push(expr())
          while (isOp(',')) {
            p++
            args.push(expr())
          }
        }
        expect(')')
        return { k: 'call', name: t.v, args }
      }
      return { k: 'var', name: t.v }
    }
    if (t.v === '(') {
      const e = expr()
      expect(')')
      return e
    }
    throw new Error(`Unexpected "${t.v}" in "${src}"`)
  }
  const tree = expr()
  if (p < toks.length) throw new Error(`Unexpected trailing input in "${src}"`)
  return tree
}

function run(n: Node, vars: Record<string, number>): number {
  switch (n.k) {
    case 'num':
      return n.v
    case 'var': {
      if (!Object.hasOwn(vars, n.name)) throw new Error(`Unknown variable "${n.name}"`)
      return vars[n.name] as number
    }
    case 'neg':
      return -run(n.a, vars)
    case 'call': {
      const f = Object.hasOwn(FUNCS, n.name) ? FUNCS[n.name] : undefined
      if (!f) throw new Error(`Unknown function "${n.name}"`)
      return f(...n.args.map((a) => run(a, vars)))
    }
    case 'bin': {
      const a = run(n.a, vars)
      const b = run(n.b, vars)
      switch (n.op) {
        case '+':
          return a + b
        case '-':
          return a - b
        case '*':
          return a * b
        case '/':
          return b === 0 ? 0 : a / b
        default:
          return b === 0 ? 0 : a % b
      }
    }
  }
}

const cache = new Map<string, Node>()

export function evaluate(src: string, vars: Record<string, number>): number {
  let tree = cache.get(src)
  if (!tree) {
    tree = parse(src)
    cache.set(src, tree)
  }
  return run(tree, vars)
}

/** Throws with a readable message when the formula is malformed. Used by schema validation. */
export function assertFormula(src: string): void {
  parse(src)
}
