import { SCHEMA_VERSION } from './types'
import type { Project } from './types'
import { parseProject } from '@/data/schemas'

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>

/**
 * Migrations keyed by the version they upgrade FROM. When the schema changes, bump SCHEMA_VERSION
 * and add `[oldVersion]: (raw) => upgraded` here. Saved projects are upgraded step by step on load.
 */
export const MIGRATIONS: Record<number, Migration> = {}

export function migrateProject(raw: unknown): Project {
  if (typeof raw !== 'object' || raw === null) throw new Error('Invalid project file: not an object')
  let cur = { ...(raw as Record<string, unknown>) }
  let v = typeof cur.schemaVersion === 'number' ? cur.schemaVersion : 0
  if (v > SCHEMA_VERSION) {
    throw new Error(
      `This project was saved by a newer version of the app (schema ${v}, this app reads up to ${SCHEMA_VERSION}).`,
    )
  }
  while (v < SCHEMA_VERSION) {
    const step = MIGRATIONS[v]
    if (!step) throw new Error(`Cannot upgrade project from schema version ${v}.`)
    cur = { ...step(cur), schemaVersion: v + 1 }
    v += 1
  }
  return parseProject(cur)
}
