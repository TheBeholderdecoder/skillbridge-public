import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/api'

afterEach(() => vi.unstubAllGlobals())

describe('API errors', () => {
  it('explains an interrupted registration without repeating it', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    await expect(api('/api/auth/register', { method: 'POST' })).rejects.toThrow('try signing in before creating an account again')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('preserves server validation errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Enter a valid email address' }), { status: 400 })))
    await expect(api('/api/auth/register')).rejects.toThrow('Enter a valid email address')
  })

  it('warns that a failed submission may have reached the server', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    await expect(api('/api/projects', { method: 'POST' })).rejects.toThrow('Your submission may have succeeded')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('reports the status when the server does not return JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Service unavailable', { status: 503 })))
    await expect(api('/api/session')).rejects.toThrow('Request failed (503)')
  })
})
