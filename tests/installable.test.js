import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))

describe('installable app', () => {
  it('provides correctly sized app icons for the manifest and iOS', () => {
    expect(manifest.display).toBe('standalone')
    for (const [file, size] of [
      ['public/icons/icon-192.png', 192],
      ['public/icons/icon-512.png', 512],
      ['public/icons/icon-maskable-512.png', 512],
      ['public/icons/apple-touch-icon.png', 180],
    ]) {
      const png = readFileSync(file)
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(png.readUInt32BE(16)).toBe(size)
      expect(png.readUInt32BE(20)).toBe(size)
    }
    expect(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable')).toBe(true)
  })

  it('falls back offline for navigation without intercepting API requests', async () => {
    const listeners = {}
    const offline = new Response('offline')
    const cache = { add: vi.fn(), match: vi.fn().mockResolvedValue(offline) }
    const network = vi.fn().mockRejectedValue(new TypeError('offline'))
    runInNewContext(readFileSync('public/service-worker.js', 'utf8'), {
      self: {
        location: { origin: 'https://skillbridge.example' },
        addEventListener: (name, handler) => { listeners[name] = handler },
      },
      caches: { open: vi.fn().mockResolvedValue(cache) },
      fetch: network,
      URL,
      Response,
    })
    let response
    listeners.fetch({
      request: { url: 'https://skillbridge.example/', method: 'GET', mode: 'navigate' },
      respondWith: (promise) => { response = promise },
    })
    expect(await response).toBe(offline)
    expect(cache.match).toHaveBeenCalledWith('/skillbridge-offline-v1')

    const respondWith = vi.fn()
    listeners.fetch({
      request: { url: 'https://skillbridge.example/api/session', method: 'GET', mode: 'navigate' },
      respondWith,
    })
    expect(respondWith).not.toHaveBeenCalled()
    expect(network).toHaveBeenCalledTimes(1)
  })
})
