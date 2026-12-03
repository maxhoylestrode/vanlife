import { describe, expect, it } from 'vitest'
import { exteriorMeshFlags } from './exterior'

describe('exterior mesh flags', () => {
  it('hides load-area decoration with the cutaway, keeps it without', () => {
    expect(exteriorMeshFlags('cargo_shut_lines', false, true).visible).toBe(false)
    expect(exteriorMeshFlags('cargo_shut_lines', false, false).visible).toBe(true)
    expect(exteriorMeshFlags('cab_body', false, true).visible).toBe(true)
    expect(exteriorMeshFlags('wheel_tyres', false, true).visible).toBe(true)
  })
  it('lets solid bodywork cast shadows but not glass, trim or cab furniture', () => {
    expect(exteriorMeshFlags('cab_body', false, true).castShadow).toBe(true)
    expect(exteriorMeshFlags('wheel_tyres', false, true).castShadow).toBe(true)
    expect(exteriorMeshFlags('glass_windscreen', true, true).castShadow).toBe(false)
    expect(exteriorMeshFlags('glass_windscreen', true, true).receiveShadow).toBe(false)
    expect(exteriorMeshFlags('cab_seats', false, true).castShadow).toBe(false)
    expect(exteriorMeshFlags('cargo_handles', false, false).castShadow).toBe(false)
  })
})
