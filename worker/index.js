const SESSION_COOKIE = 'sabi_session'
const SESSION_MAX_AGE = 60 * 60 * 24 * 14
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

function json(data, status = 200, headers = {}) {
  const responseHeaders = new Headers(headers)
  responseHeaders.set('Content-Type', 'application/json; charset=utf-8')
  responseHeaders.set('Cache-Control', 'no-store')
  responseHeaders.set('X-Content-Type-Options', 'nosniff')
  responseHeaders.set('Referrer-Policy', 'same-origin')
  return new Response(JSON.stringify(data), { status, headers: responseHeaders })
}

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status })
}

function requireRole(user, role) {
  if (!user) fail('Please sign in to continue', 401)
  if (user.role !== role) fail('You do not have permission to do that', 403)
}

function requiredText(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    fail(`${label} is required and must be at most ${maxLength} characters`)
  }
  return value.trim()
}

function safeUser(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    trade: row.trade,
    category: row.category,
    location: row.location,
    rate: row.rate,
    bio: row.bio,
    verified: Boolean(row.verified),
    createdAt: row.created_at,
  }
}

function randomHex(bytes = 16) {
  const value = crypto.getRandomValues(new Uint8Array(bytes))
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function digestHex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function parseCookies(request) {
  const cookies = new Map()
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0) cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim())
  }
  return cookies
}

function sessionCookie(token, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}${secure}`
}

function expiredCookie(request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`
}

async function readJson(request, maxBytes = 32_768) {
  const length = Number(request.headers.get('Content-Length') ?? 0)
  if (length > maxBytes) fail('Request body is too large', 413)
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) fail('Request body is too large', 413)
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    fail('Request body must be valid JSON')
  }
}

function hexToBytes(value) {
  const bytes = new Uint8Array(value.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function bytesToHex(value) {
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function hashPassword(password, salt = randomHex(16)) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt: hexToBytes(salt),
    iterations: 100_000,
  }, key, 256)
  return `pbkdf2$100000$${salt}$${bytesToHex(new Uint8Array(bits))}`
}

async function verifyPassword(password, stored) {
  const [algorithm, iterationText, salt, expected] = stored.split('$')
  if (algorithm !== 'pbkdf2' || iterationText !== '100000' || !/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{64}$/.test(expected ?? '')) {
    return false
  }
  return (await hashPassword(password, salt)) === stored
}

async function getUser(request, db) {
  const token = parseCookies(request).get(SESSION_COOKIE)
  if (!token) return null
  const tokenHash = await digestHex(decodeURIComponent(token))
  const row = await db.prepare(`SELECT u.id, u.name, u.email, u.role, u.trade, u.category, u.location, u.rate, u.bio, u.verified, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > datetime('now')`).bind(tokenHash).first()
  return safeUser(row)
}

async function createSession(userId, db) {
  const token = randomHex(32)
  const tokenHash = await digestHex(token)
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString().slice(0, 19).replace('T', ' ')
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, userId, expiresAt).run()
  return token
}

async function ensureConfiguredAdmin(db, env) {
  const email = env.SABI_ADMIN_EMAIL?.trim().toLowerCase()
  const password = env.SABI_ADMIN_PASSWORD
  if (!email && !password) return
  if (!email || !password || password.length < 12) {
    throw new Error('Set both SABI_ADMIN_EMAIL and SABI_ADMIN_PASSWORD (at least 12 characters)')
  }
  const existing = await db.prepare('SELECT id, role FROM users WHERE email = ?').bind(email).first()
  if (existing && existing.role !== 'admin') {
    throw new Error('The configured SkillBridge admin email is already registered as a non-admin account')
  }
  if (!existing) {
    await db.prepare('INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
      .bind(randomHex(), 'SkillBridge administrator', email, await hashPassword(password), 'admin').run()
  }
}

function decodeImage(value) {
  if (typeof value !== 'string' || value.length > 7_000_000) fail('Choose an image smaller than 5 MB')
  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
  if (!match) fail('Upload a JPEG, PNG, or WebP image')
  let binary
  try {
    binary = atob(match[2])
  } catch {
    fail('Choose a valid image smaller than 5 MB')
  }
  if (!binary.length || binary.length > MAX_IMAGE_BYTES || btoa(binary) !== match[2]) {
    fail('Choose a valid image smaller than 5 MB')
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  const signature = match[1] === 'png'
    ? bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
    : match[1] === 'jpeg'
      ? bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217
      : bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  if (!signature) fail('The image content does not match its file type')
  const extension = match[1] === 'jpeg' ? 'jpg' : match[1]
  return { bytes, extension, contentType: `image/${match[1]}` }
}

function portfolioItem(row) {
  return {
    id: row.id,
    makerId: row.maker_id,
    makerName: row.maker_name,
    title: row.title,
    description: row.description,
    imageUrl: `/uploads/${row.image_file}`,
    createdAt: row.created_at,
  }
}

async function getOrCreateConversation(db, hirerId, makerId) {
  await db.prepare('INSERT OR IGNORE INTO conversations (id, hirer_id, maker_id) VALUES (?, ?, ?)')
    .bind(randomHex(), hirerId, makerId).run()
  return db.prepare('SELECT * FROM conversations WHERE hirer_id = ? AND maker_id = ?')
    .bind(hirerId, makerId).first()
}

async function queryAll(db, sql, ...values) {
  const result = await db.prepare(sql).bind(...values).all()
  return result.results ?? []
}

async function handler(request, env) {
  const url = new URL(request.url)
  const route = url.pathname
  const method = request.method
  const db = env.DB
  const portfolioImages = env.PORTFOLIO_IMAGES

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' } })
  if (method === 'GET' && route === '/api/health') {
    await db.prepare('SELECT 1').first()
    return json({ status: 'ok' })
  }

  const imageMatch = route.match(/^\/uploads\/([a-f0-9]{32}\.(?:jpg|png|webp))$/)
  if (method === 'GET' && imageMatch) {
    const object = await portfolioImages.getWithMetadata(imageMatch[1], { type: 'arrayBuffer' })
    if (!object.value) return json({ error: 'Image not found' }, 404)
    return new Response(object.value, {
      headers: {
        'Content-Type': object.metadata?.contentType ?? 'application/octet-stream',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    })
  }

  const user = await getUser(request, db)

  if (method === 'POST' && route === '/api/auth/register') {
    const body = await readJson(request)
    const name = requiredText(body.name, 'Name', 80)
    const email = requiredText(body.email, 'Email', 254).toLowerCase()
    const password = requiredText(body.password, 'Password', 200)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address')
    if (password.length < 8) fail('Password must be at least 8 characters')
    if (!['hirer', 'maker'].includes(body.role)) fail('Choose a valid account type')
    if (email === env.SABI_ADMIN_EMAIL?.trim().toLowerCase()) fail('This email is reserved for the administrator', 409)
    if (await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()) fail('An account with this email already exists', 409)
    const id = randomHex()
    await db.prepare('INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, email, await hashPassword(password), body.role).run()
    const token = await createSession(id, db)
    const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first()
    return json({ user: safeUser(row) }, 201, { 'Set-Cookie': sessionCookie(token, request) })
  }

  if (method === 'POST' && route === '/api/auth/login') {
    const body = await readJson(request)
    const email = requiredText(body.email, 'Email', 254).toLowerCase()
    const password = requiredText(body.password, 'Password', 200)
    if (env.SABI_ADMIN_EMAIL || env.SABI_ADMIN_PASSWORD) await ensureConfiguredAdmin(db, env)
    const account = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first()
    if (!account || !(await verifyPassword(password, account.password_hash))) fail('Email or password is incorrect', 401)
    const token = await createSession(account.id, db)
    return json({ user: safeUser(account) }, 200, { 'Set-Cookie': sessionCookie(token, request) })
  }

  if (method === 'POST' && route === '/api/auth/logout') {
    const token = parseCookies(request).get(SESSION_COOKIE)
    if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digestHex(decodeURIComponent(token))).run()
    return json({ ok: true }, 200, { 'Set-Cookie': expiredCookie(request) })
  }

  if (method === 'GET' && route === '/api/session') return json({ user })

  if (method === 'GET' && route === '/api/artisans') {
    const query = (url.searchParams.get('search') ?? '').trim().slice(0, 100)
    const category = (url.searchParams.get('category') ?? '').trim().slice(0, 60)
    const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
    const rows = await queryAll(db, `SELECT id, name, trade, category, location, rate, bio, verified, created_at
      FROM users WHERE role = 'maker' AND verified = 1
        AND (? = '' OR category = ?) AND (? = '' OR name LIKE ? ESCAPE '\\' OR trade LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')
      ORDER BY created_at DESC LIMIT 100`, category, category, query, pattern, pattern, pattern, pattern)
    return json({ artisans: rows.map((row) => ({ ...safeUser(row), image: '', avatar: '' })) })
  }

  if (method === 'GET' && route === '/api/saved') {
    requireRole(user, 'hirer')
    const rows = await queryAll(db, 'SELECT maker_id FROM saved_makers WHERE hirer_id = ? ORDER BY created_at DESC', user.id)
    return json({ makerIds: rows.map((row) => row.maker_id) })
  }

  const savedMatch = route.match(/^\/api\/saved\/([a-f0-9]{32})$/)
  if (savedMatch && ['PUT', 'DELETE'].includes(method)) {
    requireRole(user, 'hirer')
    if (!await db.prepare("SELECT id FROM users WHERE id = ? AND role = 'maker' AND verified = 1").bind(savedMatch[1]).first()) fail('Maker not found', 404)
    if (method === 'PUT') {
      await db.prepare('INSERT OR IGNORE INTO saved_makers (hirer_id, maker_id) VALUES (?, ?)').bind(user.id, savedMatch[1]).run()
    } else {
      await db.prepare('DELETE FROM saved_makers WHERE hirer_id = ? AND maker_id = ?').bind(user.id, savedMatch[1]).run()
    }
    const rows = await queryAll(db, 'SELECT maker_id FROM saved_makers WHERE hirer_id = ? ORDER BY created_at DESC', user.id)
    return json({ makerIds: rows.map((row) => row.maker_id) })
  }

  if (method === 'PUT' && route === '/api/profile') {
    requireRole(user, 'maker')
    const body = await readJson(request)
    const trade = requiredText(body.trade, 'Craft or trade', 100)
    const category = requiredText(body.category, 'Category', 60)
    const location = requiredText(body.location, 'Location', 120)
    const bio = requiredText(body.bio, 'About your work', 1200)
    const rate = body.rate === '' || body.rate == null ? null : Number(body.rate)
    if (rate !== null && (!Number.isSafeInteger(rate) || rate < 0 || rate > 100_000_000)) fail('Rate must be a non-negative whole number')
    await db.prepare('UPDATE users SET trade = ?, category = ?, location = ?, rate = ?, bio = ?, verified = 1 WHERE id = ?')
      .bind(trade, category, location, rate, bio, user.id).run()
    return json({
      user: safeUser(await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()),
      note: 'Profile saved and published. Hirers can now discover your maker profile and portfolio.',
    })
  }

  if (method === 'GET' && route === '/api/projects') {
    if (!user) fail('Please sign in to continue', 401)
    if (user.role === 'hirer') {
      return json({ projects: await queryAll(db, `SELECT p.id, p.title, p.description, p.budget, p.status, p.created_at, u.id AS maker_id, u.name AS maker_name
        FROM projects p JOIN users u ON u.id = p.maker_id WHERE p.hirer_id = ? ORDER BY p.created_at DESC`, user.id) })
    }
    if (user.role === 'maker') {
      return json({ projects: await queryAll(db, `SELECT p.id, p.title, p.description, p.budget, p.status, p.created_at, u.id AS hirer_id, u.name AS hirer_name
        FROM projects p JOIN users u ON u.id = p.hirer_id WHERE p.maker_id = ? ORDER BY p.created_at DESC`, user.id) })
    }
    return json({ projects: [] })
  }

  if (method === 'POST' && route === '/api/projects') {
    requireRole(user, 'hirer')
    const body = await readJson(request)
    const makerId = requiredText(body.makerId, 'Maker', 64)
    const title = requiredText(body.title, 'Project title', 120)
    const description = requiredText(body.description, 'Project description', 2000)
    const budget = body.budget === '' || body.budget == null ? null : Number(body.budget)
    if (budget !== null && (!Number.isSafeInteger(budget) || budget < 0 || budget > 1_000_000_000)) fail('Budget must be a non-negative whole number')
    if (!await db.prepare("SELECT id FROM users WHERE id = ? AND role = 'maker' AND verified = 1").bind(makerId).first()) fail('Maker not found', 404)
    const id = randomHex()
    const conversation = await getOrCreateConversation(db, user.id, makerId)
    const message = `Project request: ${title}\n\n${description}${budget == null ? '' : `\n\nBudget: ₦${budget.toLocaleString()}`}`
    await db.batch([
      db.prepare('INSERT INTO projects (id, hirer_id, maker_id, title, description, budget) VALUES (?, ?, ?, ?, ?, ?)').bind(id, user.id, makerId, title, description, budget),
      db.prepare('INSERT INTO messages (id, conversation_id, sender_id, body) VALUES (?, ?, ?, ?)').bind(randomHex(), conversation.id, user.id, message),
    ])
    return json({ project: { id, title, description, budget, status: 'pending' } }, 201)
  }

  if (method === 'GET' && route === '/api/conversations') {
    if (!user || !['hirer', 'maker'].includes(user.role)) fail('Please sign in as a hirer or maker', user ? 403 : 401)
    return json({ conversations: await queryAll(db, `SELECT c.id, c.hirer_id, c.maker_id, c.created_at,
      h.name AS hirer_name, m.name AS maker_name,
      (SELECT body FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message_at
      FROM conversations c JOIN users h ON h.id = c.hirer_id JOIN users m ON m.id = c.maker_id
      WHERE c.hirer_id = ? OR c.maker_id = ? ORDER BY COALESCE(last_message_at, c.created_at) DESC`, user.id, user.id) })
  }

  if (method === 'POST' && route === '/api/conversations') {
    requireRole(user, 'hirer')
    const body = await readJson(request)
    const makerId = requiredText(body.makerId, 'Maker', 64)
    if (!await db.prepare("SELECT id FROM users WHERE id = ? AND role = 'maker' AND verified = 1").bind(makerId).first()) fail('Maker not found', 404)
    const conversation = await getOrCreateConversation(db, user.id, makerId)
    if (typeof body.message === 'string' && body.message.trim()) {
      await db.prepare('INSERT INTO messages (id, conversation_id, sender_id, body) VALUES (?, ?, ?, ?)')
        .bind(randomHex(), conversation.id, user.id, requiredText(body.message, 'Message', 2000)).run()
    }
    return json({ conversation }, 201)
  }

  const conversationMatch = route.match(/^\/api\/conversations\/([a-f0-9]{32})\/messages$/)
  if (conversationMatch && ['GET', 'POST'].includes(method)) {
    if (!user || !['hirer', 'maker'].includes(user.role)) fail('Please sign in as a hirer or maker', user ? 403 : 401)
    const conversationId = conversationMatch[1]
    if (!await db.prepare('SELECT id FROM conversations WHERE id = ? AND (hirer_id = ? OR maker_id = ?)')
      .bind(conversationId, user.id, user.id).first()) fail('Conversation not found', 404)
    if (method === 'GET') {
      return json({ messages: await queryAll(db, `SELECT id, conversation_id, sender_id, body, created_at FROM messages
        WHERE conversation_id = ? ORDER BY created_at ASC, id ASC LIMIT 500`, conversationId) })
    }
    const body = await readJson(request)
    const text = requiredText(body.message, 'Message', 2000)
    const id = randomHex()
    await db.prepare('INSERT INTO messages (id, conversation_id, sender_id, body) VALUES (?, ?, ?, ?)')
      .bind(id, conversationId, user.id, text).run()
    return json({ message: { id, conversation_id: conversationId, sender_id: user.id, body: text, created_at: new Date().toISOString() } }, 201)
  }

  if (method === 'GET' && route === '/api/portfolio') {
    const makerId = (url.searchParams.get('makerId') ?? '').trim()
    if (makerId && user?.role === 'maker' && user.id === makerId) {
      const rows = await queryAll(db, `SELECT p.id, p.maker_id, p.title, p.description, p.image_file, p.created_at, u.name AS maker_name
        FROM portfolio_items p JOIN users u ON u.id = p.maker_id WHERE p.maker_id = ? ORDER BY p.created_at DESC LIMIT 50`, makerId)
      return json({ items: rows.map(portfolioItem) })
    }
    if (makerId && !await db.prepare("SELECT id FROM users WHERE id = ? AND role = 'maker' AND verified = 1").bind(makerId).first()) fail('Maker not found', 404)
    const rows = makerId
      ? await queryAll(db, `SELECT p.id, p.maker_id, p.title, p.description, p.image_file, p.created_at, u.name AS maker_name
        FROM portfolio_items p JOIN users u ON u.id = p.maker_id WHERE p.maker_id = ? ORDER BY p.created_at DESC LIMIT 50`, makerId)
      : await queryAll(db, `SELECT p.id, p.maker_id, p.title, p.description, p.image_file, p.created_at, u.name AS maker_name
        FROM portfolio_items p JOIN users u ON u.id = p.maker_id
        WHERE u.role = 'maker' AND u.verified = 1 ORDER BY p.created_at DESC LIMIT 100`)
    return json({ items: rows.map(portfolioItem) })
  }

  if (method === 'POST' && route === '/api/portfolio') {
    requireRole(user, 'maker')
    const count = await db.prepare('SELECT COUNT(*) AS count FROM portfolio_items WHERE maker_id = ?').bind(user.id).first()
    if (count.count >= 20) fail('A portfolio can contain up to 20 projects', 409)
    const body = await readJson(request, 7_000_000)
    const title = requiredText(body.title, 'Project title', 120)
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    if (description.length > 1000) fail('Description must be at most 1000 characters')
    const image = decodeImage(body.imageData)
    const id = randomHex()
    const imageFile = `${id}.${image.extension}`
    await portfolioImages.put(imageFile, image.bytes, { metadata: { contentType: image.contentType } })
    try {
      await db.prepare('INSERT INTO portfolio_items (id, maker_id, title, description, image_file) VALUES (?, ?, ?, ?, ?)')
        .bind(id, user.id, title, description, imageFile).run()
    } catch (error) {
      await portfolioImages.delete(imageFile)
      throw error
    }
    const row = await db.prepare(`SELECT p.id, p.maker_id, p.title, p.description, p.image_file, p.created_at, u.name AS maker_name
      FROM portfolio_items p JOIN users u ON u.id = p.maker_id WHERE p.id = ?`).bind(id).first()
    return json({ item: portfolioItem(row) }, 201)
  }

  const portfolioMatch = route.match(/^\/api\/portfolio\/([a-f0-9]{32})$/)
  if (method === 'DELETE' && portfolioMatch) {
    requireRole(user, 'maker')
    const item = await db.prepare('SELECT id, image_file FROM portfolio_items WHERE id = ? AND maker_id = ?')
      .bind(portfolioMatch[1], user.id).first()
    if (!item) fail('Portfolio project not found', 404)
    await db.prepare('DELETE FROM portfolio_items WHERE id = ? AND maker_id = ?').bind(item.id, user.id).run()
    await portfolioImages.delete(item.image_file)
    return json({ ok: true })
  }

  if (method === 'GET' && route === '/api/jobs') {
    if (!user || !['hirer', 'maker'].includes(user.role)) fail('Please sign in as a hirer or maker', user ? 403 : 401)
    if (user.role === 'maker') {
      return json({ jobs: await queryAll(db, `SELECT j.id, j.hirer_id, j.title, j.description, j.category, j.location, j.budget, j.status, j.created_at, u.name AS hirer_name,
        a.id AS application_id, a.status AS application_status
        FROM job_posts j JOIN users u ON u.id = j.hirer_id
        LEFT JOIN job_applications a ON a.job_id = j.id AND a.maker_id = ?
        WHERE j.status = 'open' ORDER BY j.created_at DESC LIMIT 100`, user.id) })
    }
    return json({ jobs: await queryAll(db, `SELECT j.id, j.hirer_id, j.title, j.description, j.category, j.location, j.budget, j.status, j.created_at,
      (SELECT COUNT(*) FROM job_applications a WHERE a.job_id = j.id) AS applications_count
      FROM job_posts j WHERE j.hirer_id = ? ORDER BY j.created_at DESC LIMIT 100`, user.id) })
  }

  if (method === 'POST' && route === '/api/jobs') {
    requireRole(user, 'hirer')
    const body = await readJson(request)
    const title = requiredText(body.title, 'Job title', 120)
    const description = requiredText(body.description, 'Job description', 3000)
    const category = requiredText(body.category, 'Skill category', 80)
    const location = typeof body.location === 'string' ? body.location.trim().slice(0, 120) : ''
    const budget = body.budget === '' || body.budget == null ? null : Number(body.budget)
    if (budget !== null && (!Number.isSafeInteger(budget) || budget < 0 || budget > 1_000_000_000)) fail('Budget must be a non-negative whole number')
    const id = randomHex()
    await db.prepare('INSERT INTO job_posts (id, hirer_id, title, description, category, location, budget) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, user.id, title, description, category, location, budget).run()
    return json({ job: { id, hirer_id: user.id, title, description, category, location, budget, status: 'open' } }, 201)
  }

  const jobMatch = route.match(/^\/api\/jobs\/([a-f0-9]{32})$/)
  if (jobMatch && method === 'DELETE') {
    requireRole(user, 'hirer')
    const result = await db.prepare("UPDATE job_posts SET status = 'closed' WHERE id = ? AND hirer_id = ? AND status = 'open'")
      .bind(jobMatch[1], user.id).run()
    if (result.meta.changes === 0) fail('Open job not found', 404)
    return json({ ok: true })
  }

  const applicationsForJobMatch = route.match(/^\/api\/jobs\/([a-f0-9]{32})\/applications$/)
  if (applicationsForJobMatch && method === 'GET') {
    requireRole(user, 'hirer')
    const job = await db.prepare('SELECT id, hirer_id FROM job_posts WHERE id = ?').bind(applicationsForJobMatch[1]).first()
    if (!job || job.hirer_id !== user.id) fail('Job not found', 404)
    return json({ applications: await queryAll(db, `SELECT a.id, a.job_id, a.message, a.status, a.created_at, j.title AS job_title, u.id AS maker_id, u.name AS maker_name, u.trade
      FROM job_applications a JOIN job_posts j ON j.id = a.job_id JOIN users u ON u.id = a.maker_id
      WHERE j.hirer_id = ? AND a.job_id = ? ORDER BY a.created_at DESC`, user.id, job.id) })
  }

  if (applicationsForJobMatch && method === 'POST') {
    requireRole(user, 'maker')
    if (!user.verified) fail('Your maker profile must be verified before applying', 403)
    const job = await db.prepare('SELECT id, status FROM job_posts WHERE id = ?').bind(applicationsForJobMatch[1]).first()
    if (!job || job.status !== 'open') fail('This job is no longer open', 404)
    const body = await readJson(request)
    const message = requiredText(body.message, 'Application message', 2000)
    const id = randomHex()
    try {
      await db.prepare('INSERT INTO job_applications (id, job_id, maker_id, message) VALUES (?, ?, ?, ?)')
        .bind(id, job.id, user.id, message).run()
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed')) fail('You have already applied to this job', 409)
      throw error
    }
    return json({ application: { id, job_id: job.id, message, status: 'pending' } }, 201)
  }

  if (method === 'GET' && route === '/api/job-applications') {
    if (!user || !['hirer', 'maker'].includes(user.role)) fail('Please sign in as a hirer or maker', user ? 403 : 401)
    const applications = user.role === 'maker'
      ? await queryAll(db, `SELECT a.id, a.job_id, a.message, a.status, a.created_at, j.title AS job_title, j.category, j.location, j.budget, u.name AS hirer_name
        FROM job_applications a JOIN job_posts j ON j.id = a.job_id JOIN users u ON u.id = j.hirer_id
        WHERE a.maker_id = ? ORDER BY a.created_at DESC`, user.id)
      : await queryAll(db, `SELECT a.id, a.job_id, a.message, a.status, a.created_at, j.title AS job_title, u.id AS maker_id, u.name AS maker_name, u.trade
        FROM job_applications a JOIN job_posts j ON j.id = a.job_id JOIN users u ON u.id = a.maker_id
        WHERE j.hirer_id = ? ORDER BY a.created_at DESC`, user.id)
    return json({ applications })
  }

  const applicationMatch = route.match(/^\/api\/job-applications\/([a-f0-9]{32})$/)
  if (method === 'PATCH' && applicationMatch) {
    requireRole(user, 'hirer')
    const body = await readJson(request)
    if (!['accepted', 'declined'].includes(body.status)) fail('Choose a valid application status')
    const application = await db.prepare(`SELECT a.*, j.hirer_id, j.title AS job_title
      FROM job_applications a JOIN job_posts j ON j.id = a.job_id WHERE a.id = ?`).bind(applicationMatch[1]).first()
    if (!application || application.hirer_id !== user.id) fail('Application not found', 404)
    const result = await db.prepare("UPDATE job_applications SET status = ? WHERE id = ? AND status = 'pending'")
      .bind(body.status, application.id).run()
    if (result.meta.changes === 0) fail('This application has already been reviewed', 409)
    if (body.status === 'accepted') {
      const conversation = await getOrCreateConversation(db, user.id, application.maker_id)
      await db.prepare('INSERT INTO messages (id, conversation_id, sender_id, body) VALUES (?, ?, ?, ?)')
        .bind(randomHex(), conversation.id, user.id, `Your application for "${application.job_title}" has been accepted. Let's discuss the next steps.`).run()
    }
    return json({ ok: true })
  }

  const projectMatch = route.match(/^\/api\/projects\/([a-f0-9]{32})$/)
  if (method === 'PATCH' && projectMatch) {
    requireRole(user, 'maker')
    const body = await readJson(request)
    if (!['accepted', 'declined', 'completed'].includes(body.status)) fail('Choose a valid project status')
    const result = await db.prepare('UPDATE projects SET status = ? WHERE id = ? AND maker_id = ?')
      .bind(body.status, projectMatch[1], user.id).run()
    if (result.meta.changes === 0) fail('Project not found', 404)
    return json({ ok: true })
  }

  if (method === 'GET' && route === '/api/admin/summary') {
    requireRole(user, 'admin')
    return json({ summary: await db.prepare(`SELECT
      (SELECT COUNT(*) FROM users WHERE role != 'admin') AS members,
      (SELECT COUNT(*) FROM users WHERE role = 'maker' AND verified = 1) AS active_makers,
      (SELECT COUNT(*) FROM projects WHERE status = 'pending') AS open_projects,
      (SELECT COUNT(*) FROM users WHERE role = 'maker' AND verified = 0) AS pending_verifications`).first() })
  }

  if (method === 'GET' && route === '/api/admin/users') {
    requireRole(user, 'admin')
    return json({ users: (await queryAll(db, `SELECT id, name, email, role, trade, category, location, verified, created_at FROM users
      WHERE role != 'admin' ORDER BY created_at DESC LIMIT 200`)).map(safeUser) })
  }

  const verifyMatch = route.match(/^\/api\/admin\/makers\/([a-f0-9]{32})\/verification$/)
  if (method === 'PATCH' && verifyMatch) {
    requireRole(user, 'admin')
    const body = await readJson(request)
    if (typeof body.verified !== 'boolean') fail('verified must be true or false')
    const result = await db.prepare("UPDATE users SET verified = ? WHERE id = ? AND role = 'maker'")
      .bind(Number(body.verified), verifyMatch[1]).run()
    if (result.meta.changes === 0) fail('Maker not found', 404)
    return json({ ok: true })
  }

  return json({ error: 'API route not found' }, 404)
}

export default {
  async fetch(request, env) {
    try {
      if (new URL(request.url).pathname.startsWith('/api/') || new URL(request.url).pathname.startsWith('/uploads/')) {
        return await handler(request, env)
      }
      return await env.ASSETS.fetch(request)
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500
      if (status >= 500) console.error(error)
      return json({ error: status === 500 ? 'Something went wrong' : error.message }, status)
    }
  },
}
