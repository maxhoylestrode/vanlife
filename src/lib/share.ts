import LZString from 'lz-string'
import type { Project } from './types'
import { migrateProject } from './migrate'

const PREFIX = 'p1:'

/** Compress a project into a URL-fragment-safe string. A backend-free stand-in for share links. */
export function encodeProject(p: Project): string {
  return PREFIX + LZString.compressToEncodedURIComponent(JSON.stringify(p))
}

export function decodeProject(fragment: string): Project {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment
  const body = raw.startsWith('share=') ? raw.slice(6) : raw
  if (!body.startsWith(PREFIX)) throw new Error('Not a share link from this app')
  const json = LZString.decompressFromEncodedURIComponent(body.slice(PREFIX.length))
  if (!json) throw new Error('Share link is corrupted or truncated')
  return migrateProject(JSON.parse(json))
}

export function shareUrl(
  p: Project,
  base = typeof location !== 'undefined' ? location.origin + location.pathname : '',
): string {
  return `${base}#share=${encodeProject(p)}`
}
