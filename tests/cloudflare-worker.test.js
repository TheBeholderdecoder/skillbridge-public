import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'

const baseUrl = process.env.SKILLBRIDGE_BASE_URL ?? 'http://127.0.0.1:8787'
const request = async (path, { method = 'GET', body, cookie } = {}) => {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const contentType = response.headers.get('content-type') ?? ''
  const data = contentType.includes('application/json') ? await response.json() : await response.text()
  return { response, data, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] }
}

describe('Cloudflare Worker marketplace flows', () => {
  it('serves the app and completes the maker-to-hirer marketplace flow', async () => {
    const home = await request('/')
    expect(home.response.status).toBe(200)
    expect(home.data).toContain('<div id="root">')

    const health = await request('/api/health')
    expect(health.response.status).toBe(200)
    expect(health.data.status).toBe('ok')
    const guestSaved = await request('/api/saved')
    expect(guestSaved.response.status).toBe(401)

    const suffix = randomUUID().replaceAll('-', '')
    const shortPassword = 'Test-12'
    const tooShortRegistration = await request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Validation Maker', email: `short-${suffix}@example.test`, password: shortPassword, role: 'maker' },
    })
    expect(tooShortRegistration.response.status).toBe(400)
    expect(tooShortRegistration.data.error).toBe('Password must be at least 8 characters')

    const password = 'Test-123'
    const makerRegistration = await request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Validation Maker', email: `maker-${suffix}@example.test`, password, role: 'maker' },
    })
    expect(makerRegistration.response.status).toBe(201)
    expect(makerRegistration.cookie).toMatch(/^sabi_session=/)
    const makerCookie = makerRegistration.cookie
    const makerId = makerRegistration.data.user.id

    const makerLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { email: `maker-${suffix}@example.test`, password },
    })
    expect(makerLogin.response.status).toBe(200)

    const profile = await request('/api/profile', {
      method: 'PUT',
      cookie: makerCookie,
      body: { trade: `Craft-${suffix}`, category: 'Design', location: 'Lagos', bio: 'Validation profile.', rate: 5000 },
    })
    expect(profile.response.status).toBe(200)
    expect(profile.data.user.verified).toBe(true)
    const imageData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/U3sAAAAASUVORK5CYII='
    const portfolio = await request('/api/portfolio', {
      method: 'POST',
      cookie: makerCookie,
      body: { title: 'Validation project', description: 'Portfolio upload check.', imageData },
    })
    expect(portfolio.response.status).toBe(201)
    const image = await fetch(new URL(portfolio.data.item.imageUrl, baseUrl))
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')

    const hirerRegistration = await request('/api/auth/register', {
      method: 'POST',
      body: { name: 'Validation Hirer', email: `hirer-${suffix}@example.test`, password, role: 'hirer' },
    })
    expect(hirerRegistration.response.status).toBe(201)
    const hirerCookie = hirerRegistration.cookie
    const forbiddenProfile = await request('/api/profile', {
      method: 'PUT',
      cookie: hirerCookie,
      body: { trade: 'Should fail', category: 'Design', location: 'Lagos', bio: 'Should not update.' },
    })
    expect(forbiddenProfile.response.status).toBe(403)

    const artisans = await request(`/api/artisans?search=${encodeURIComponent(`Craft-${suffix}`)}`)
    expect(artisans.response.status).toBe(200)
    expect(artisans.data.artisans.map((maker) => maker.id)).toContain(makerId)

    const save = await request(`/api/saved/${makerId}`, { method: 'PUT', cookie: hirerCookie })
    expect(save.data.makerIds).toContain(makerId)

    const project = await request('/api/projects', {
      method: 'POST',
      cookie: hirerCookie,
      body: { makerId, title: 'Validation request', description: 'Build a custom item.', budget: 25000 },
    })
    expect(project.response.status).toBe(201)
    const makerProjects = await request('/api/projects', { cookie: makerCookie })
    expect(makerProjects.data.projects.map((item) => item.id)).toContain(project.data.project.id)

    const conversations = await request('/api/conversations', { cookie: makerCookie })
    expect(conversations.data.conversations).toHaveLength(1)
    const conversationId = conversations.data.conversations[0].id
    const sentMessage = await request(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      cookie: makerCookie,
      body: { message: 'Validation message.' },
    })
    expect(sentMessage.response.status).toBe(201)
    const messages = await request(`/api/conversations/${conversationId}/messages`, { cookie: hirerCookie })
    expect(messages.data.messages.some((message) => message.body === 'Validation message.')).toBe(true)

    const job = await request('/api/jobs', {
      method: 'POST',
      cookie: hirerCookie,
      body: { title: 'Validation job', description: 'Create a sample item.', category: 'Design', location: 'Lagos', budget: 10000 },
    })
    expect(job.response.status).toBe(201)
    const application = await request(`/api/jobs/${job.data.job.id}/applications`, {
      method: 'POST',
      cookie: makerCookie,
      body: { message: 'I would like to apply.' },
    })
    expect(application.response.status).toBe(201)
    const applications = await request(`/api/jobs/${job.data.job.id}/applications`, { cookie: hirerCookie })
    expect(applications.data.applications.map((item) => item.id)).toContain(application.data.application.id)
    const review = await request(`/api/job-applications/${application.data.application.id}`, {
      method: 'PATCH',
      cookie: hirerCookie,
      body: { status: 'accepted' },
    })
    expect(review.response.status).toBe(200)
  }, 30_000)
})
