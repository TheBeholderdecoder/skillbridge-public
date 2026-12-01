import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto'
import { dirname, resolve, sep, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, statSync, writeFileSync, unlinkSync } from 'node:fs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDirectory = resolve(root, '.data')
mkdirSync(dataDirectory, { recursive: true })
const databasePath = resolve(root, process.env.SABI_DATABASE_PATH ?? '.data/sabi.sqlite')
const uploadDirectory = resolve(root, process.env.SABI_UPLOAD_DIR ?? '.data/uploads')
mkdirSync(uploadDirectory, { recursive: true })

const database = new DatabaseSync(databasePath)
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('hirer', 'maker', 'admin')),
    trade TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    rate INTEGER,
    bio TEXT NOT NULL DEFAULT '',
    verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS app_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS saved_makers (
    hirer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    maker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (hirer_id, maker_id)
  );
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    hirer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    maker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    budget INTEGER,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'completed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    hirer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    maker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (hirer_id, maker_id),
    CHECK (hirer_id != maker_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS portfolio_items (
    id TEXT PRIMARY KEY,
    maker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_file TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS job_posts (
    id TEXT PRIMARY KEY,
    hirer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    budget INTEGER,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS job_applications (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES job_posts(id) ON DELETE CASCADE,
    maker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (job_id, maker_id)
  );
  CREATE INDEX IF NOT EXISTS idx_projects_hirer ON projects(hirer_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_projects_maker ON projects(maker_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_portfolio_maker ON portfolio_items(maker_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON job_posts(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_applications_job ON job_applications(job_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
`)

const automaticMakerPublishingMigration = 'automatic-maker-publishing-v1'
if (!database.prepare('SELECT id FROM app_migrations WHERE id = ?').get(automaticMakerPublishingMigration)) {
  database.exec('BEGIN')
  try {
    database.exec(`UPDATE users SET verified = 1
      WHERE role = 'maker' AND verified = 0
        AND trim(trade) != '' AND trim(category) != ''
        AND trim(location) != '' AND trim(bio) != ''`)
    database.prepare('INSERT INTO app_migrations (id) VALUES (?)').run(automaticMakerPublishingMigration)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

const statements = {
  userByEmail: database.prepare('SELECT * FROM users WHERE email = ?'),
  userById: database.prepare('SELECT id, name, email, role, trade, category, location, rate, bio, verified, created_at FROM users WHERE id = ?'),
  insertUser: database.prepare('INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)'),
  insertSession: database.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
  sessionUser: database.prepare(`SELECT u.id, u.name, u.email, u.role, u.trade, u.category, u.location, u.rate, u.bio, u.verified, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > datetime('now')`),
  deleteSession: database.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  artisans: database.prepare(`SELECT id, name, trade, category, location, rate, bio, verified, created_at
    FROM users WHERE role = 'maker' AND verified = 1
      AND (? = '' OR category = ?) AND (? = '' OR name LIKE ? OR trade LIKE ? OR location LIKE ? OR category LIKE ?)
    ORDER BY created_at DESC LIMIT 100`),
  savedList: database.prepare('SELECT maker_id FROM saved_makers WHERE hirer_id = ? ORDER BY created_at DESC'),
  saveMaker: database.prepare('INSERT OR IGNORE INTO saved_makers (hirer_id, maker_id) VALUES (?, ?)'),
  unsaveMaker: database.prepare('DELETE FROM saved_makers WHERE hirer_id = ? AND maker_id = ?'),
  isVerifiedMaker: database.prepare("SELECT id FROM users WHERE id = ? AND role = 'maker' AND verified = 1"),
  insertProject: database.prepare('INSERT INTO projects (id, hirer_id, maker_id, title, description, budget) VALUES (?, ?, ?, ?, ?, ?)'),
  projectsForHirer: database.prepare(`SELECT p.id, p.title, p.description, p.budget, p.status, p.created_at, u.id AS maker_id, u.name AS maker_name
    FROM projects p JOIN users u ON u.id = p.maker_id WHERE p.hirer_id = ? ORDER BY p.created_at DESC`),
  projectsForMaker: database.prepare(`SELECT p.id, p.title, p.description, p.budget, p.status, p.created_at, u.id AS hirer_id, u.name AS hirer_name
    FROM projects p JOIN users u ON u.id = p.hirer_id WHERE p.maker_id = ? ORDER BY p.created_at DESC`),
  updateProjectStatus: database.prepare('UPDATE projects SET status = ? WHERE id = ? AND maker_id = ?'),
  adminSummary: database.prepare(`SELECT
    (SELECT COUNT(*) FROM users WHERE role != 'admin') AS members,
    (SELECT COUNT(*) FROM users WHERE role = 'maker' AND verified = 1) AS active_makers,
    (SELECT COUNT(*) FROM projects WHERE status = 'pending') AS open_projects,
    (SELECT COUNT(*) FROM users WHERE role = 'maker' AND verified = 0) AS pending_verifications`),
  adminUsers: database.prepare(`SELECT id, name, email, role, trade, category, location, verified, created_at FROM users
    WHERE role != 'admin' ORDER BY created_at DESC LIMIT 200`),
  verifyMaker: database.prepare("UPDATE users SET verified = ? WHERE id = ? AND role = 'maker'"),
  conversationByMembers: database.prepare('SELECT * FROM conversations WHERE hirer_id = ? AND maker_id = ?'),
  conversationsForUser: database.prepare(`SELECT c.id, c.hirer_id, c.maker_id, c.created_at,
      h.name AS hirer_name, m.name AS maker_name,
      (SELECT body FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message_at
    FROM conversations c JOIN users h ON h.id = c.hirer_id JOIN users m ON m.id = c.maker_id
    WHERE c.hirer_id = ? OR c.maker_id = ? ORDER BY COALESCE(last_message_at, c.created_at) DESC`),
  messagesForConversation: database.prepare(`SELECT id, conversation_id, sender_id, body, created_at FROM messages
    WHERE conversation_id = ? ORDER BY created_at ASC, id ASC LIMIT 500`),
  insertMessage: database.prepare('INSERT INTO messages (id, conversation_id, sender_id, body) VALUES (?, ?, ?, ?)'),
  conversationParticipant: database.prepare('SELECT id FROM conversations WHERE id = ? AND (hirer_id = ? OR maker_id = ?)'),
  portfolioForMaker: database.prepare(`SELECT p.id, p.maker_id, p.title, p.description, p.image_file, p.created_at, u.name AS maker_name
    FROM portfolio_items p JOIN users u ON u.id = p.maker_id WHERE p.maker_id = ? ORDER BY p.created_at DESC LIMIT 50`),
  publicPortfolio: database.prepare(`SELECT p.id, p.maker_id, p.title, p.description, p.image_file, p.created_at, u.name AS maker_name
    FROM portfolio_items p JOIN users u ON u.id = p.maker_id
    WHERE u.role = 'maker' AND u.verified = 1 ORDER BY p.created_at DESC LIMIT 100`),
  deletePortfolioItem: database.prepare('DELETE FROM portfolio_items WHERE id = ? AND maker_id = ?'),
  jobById: database.prepare('SELECT * FROM job_posts WHERE id = ?'),
  jobsForMaker: database.prepare(`SELECT j.id, j.hirer_id, j.title, j.description, j.category, j.location, j.budget, j.status, j.created_at, u.name AS hirer_name,
      a.id AS application_id, a.status AS application_status
    FROM job_posts j JOIN users u ON u.id = j.hirer_id
    LEFT JOIN job_applications a ON a.job_id = j.id AND a.maker_id = ?
    WHERE j.status = 'open' ORDER BY j.created_at DESC LIMIT 100`),
  jobsForHirer: database.prepare(`SELECT j.id, j.hirer_id, j.title, j.description, j.category, j.location, j.budget, j.status, j.created_at,
      (SELECT COUNT(*) FROM job_applications a WHERE a.job_id = j.id) AS applications_count
    FROM job_posts j WHERE j.hirer_id = ? ORDER BY j.created_at DESC LIMIT 100`),
  insertJob: database.prepare('INSERT INTO job_posts (id, hirer_id, title, description, category, location, budget) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  closeJob: database.prepare("UPDATE job_posts SET status = 'closed' WHERE id = ? AND hirer_id = ? AND status = 'open'"),
  insertApplication: database.prepare('INSERT INTO job_applications (id, job_id, maker_id, message) VALUES (?, ?, ?, ?)'),
  applicationsForMaker: database.prepare(`SELECT a.id, a.job_id, a.message, a.status, a.created_at, j.title AS job_title, j.category, j.location, j.budget, u.name AS hirer_name
    FROM job_applications a JOIN job_posts j ON j.id = a.job_id JOIN users u ON u.id = j.hirer_id
    WHERE a.maker_id = ? ORDER BY a.created_at DESC`),
  applicationsForHirer: database.prepare(`SELECT a.id, a.job_id, a.message, a.status, a.created_at, j.title AS job_title, u.id AS maker_id, u.name AS maker_name, u.trade
    FROM job_applications a JOIN job_posts j ON j.id = a.job_id JOIN users u ON u.id = a.maker_id
    WHERE j.hirer_id = ? ORDER BY a.created_at DESC`),
  applicationById: database.prepare(`SELECT a.*, j.hirer_id, j.title AS job_title FROM job_applications a JOIN job_posts j ON j.id = a.job_id WHERE a.id = ?`),
  updateApplication: database.prepare("UPDATE job_applications SET status = ? WHERE id = ? AND status = 'pending'"),
  portfolioItemByOwner: database.prepare('SELECT id, image_file FROM portfolio_items WHERE id = ? AND maker_id = ?'),
  portfolioCount: database.prepare('SELECT COUNT(*) AS count FROM portfolio_items WHERE maker_id = ?'),
}

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password, stored) {
  const separator = stored.indexOf(':')
  const salt = stored.slice(0, separator)
  const expected = Buffer.from(stored.slice(separator + 1), 'hex')
  const actual = scryptSync(password, salt, 64)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function safeUser(row) {
  if (!row) return null
  return {
    id: row.id, name: row.name, email: row.email, role: row.role,
    trade: row.trade, category: row.category, location: row.location,
    rate: row.rate, bio: row.bio, verified: Boolean(row.verified), createdAt: row.created_at,
  }
}

function readCookie(request, name) {
  const cookies = request.headers.cookie?.split(';') ?? []
  for (const cookie of cookies) {
    const [key, ...value] = cookie.trim().split('=')
    if (key === name) return decodeURIComponent(value.join('='))
  }
  return ''
}

function send(response, status, data, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...headers,
  })
  response.end(JSON.stringify(data))
}

async function readJson(request, maxBytes = 32_768) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBytes) {
      const error = new Error('Request body is too large')
      error.status = 413
      throw error
    }
    chunks.push(chunk)
  }
  try {
    const body = Buffer.concat(chunks).toString('utf8')
    return body ? JSON.parse(body) : {}
  } catch {
    const error = new Error('Request body must be valid JSON')
    error.status = 400
    throw error
  }
}

function getOrCreateConversation(hirerId, makerId) {
  database.prepare('INSERT OR IGNORE INTO conversations (id, hirer_id, maker_id) VALUES (?, ?, ?)')
    .run(randomBytes(16).toString('hex'), hirerId, makerId)
  return statements.conversationByMembers.get(hirerId, makerId)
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

function imageFromDataUrl(value) {
  if (typeof value !== 'string' || value.length > 7_000_000) {
    throw Object.assign(new Error('Choose an image smaller than 5 MB'), { status: 400 })
  }
  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
  if (!match) throw Object.assign(new Error('Upload a JPEG, PNG, or WebP image'), { status: 400 })
  const bytes = Buffer.from(match[2], 'base64')
  if (!bytes.length || bytes.length > 5 * 1024 * 1024 || bytes.toString('base64') !== match[2]) {
    throw Object.assign(new Error('Choose a valid image smaller than 5 MB'), { status: 400 })
  }

  const signatures = {
    png: bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    jpeg: bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9,
    webp: bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  }
  if (!signatures[match[1]]) throw Object.assign(new Error('The image content does not match its file type'), { status: 400 })
  return { bytes, extension: match[1] === 'jpeg' ? 'jpg' : match[1] }
}

function requiredText(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw Object.assign(new Error(`${label} is required and must be at most ${maxLength} characters`), { status: 400 })
  }
  return value.trim()
}

function requireRole(user, role) {
  if (!user) throw Object.assign(new Error('Please sign in to continue'), { status: 401 })
  if (user.role !== role) throw Object.assign(new Error('You do not have permission to do that'), { status: 403 })
}

function createSession(userId) {
  const token = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const expiry = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString().replace('T', ' ').slice(0, 19)
  statements.insertSession.run(tokenHash, userId, expiry)
  return token
}

function setSessionCookie(response, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  response.setHeader('Set-Cookie', `sabi_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600${secure}`)
}

function clearSessionCookie(response) {
  response.setHeader('Set-Cookie', 'sabi_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0')
}

function ensureAdminFromEnvironment() {
  const email = process.env.SABI_ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.SABI_ADMIN_PASSWORD
  if (!email && !password) return
  if (!email || !password || password.length < 12) {
    throw new Error('Set both SABI_ADMIN_EMAIL and SABI_ADMIN_PASSWORD (at least 12 characters)')
  }
  const existing = statements.userByEmail.get(email)
  if (existing && existing.role !== 'admin') {
    throw new Error('The configured SkillBridge admin email is already registered as a non-admin account')
  }
  if (!existing) {
    const id = randomBytes(16).toString('hex')
    statements.insertUser.run(id, 'SkillBridge administrator', email, hashPassword(password), 'admin')
    console.log(`Created the configured SABI admin account for ${email}`)
  }
}

ensureAdminFromEnvironment()

export function createApiServer() {
  const serveFrontend = process.env.SABI_SERVE_FRONTEND === 'true'
  const frontendDirectory = resolve(root, 'dist')
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const route = url.pathname
    const method = request.method ?? 'GET'

    if (method === 'OPTIONS') {
      response.writeHead(204, { Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' }).end()
      return
    }
    if (method === 'GET' && route === '/api/health') {
      send(response, 200, { status: 'ok' })
      return
    }

    try {
      const rawToken = readCookie(request, 'sabi_session')
      const tokenHash = rawToken ? createHash('sha256').update(rawToken).digest('hex') : ''
      const user = tokenHash ? safeUser(statements.sessionUser.get(tokenHash)) : null

      const uploadMatch = route.match(/^\/uploads\/([a-f0-9]{32}\.(?:jpg|png|webp))$/)
      if (method === 'GET' && uploadMatch) {
        let contents
        try {
          const filePath = resolve(uploadDirectory, uploadMatch[1])
          contents = readFileSync(filePath)
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
          send(response, 404, { error: 'Image not found' })
          return
        }
        const contentType = uploadMatch[1].endsWith('.jpg') ? 'image/jpeg'
          : uploadMatch[1].endsWith('.png') ? 'image/png' : 'image/webp'
        response.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        })
        response.end(contents)
        return
      }

      if (method === 'POST' && route === '/api/auth/register') {
        const body = await readJson(request)
        const name = requiredText(body.name, 'Name', 80)
        const email = requiredText(body.email, 'Email', 254).toLowerCase()
        const password = requiredText(body.password, 'Password', 200)
        const role = body.role
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(new Error('Enter a valid email address'), { status: 400 })
        if (password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters'), { status: 400 })
        if (!['hirer', 'maker'].includes(role)) throw Object.assign(new Error('Choose a valid account type'), { status: 400 })
        if (statements.userByEmail.get(email)) throw Object.assign(new Error('An account with this email already exists'), { status: 409 })
        const id = randomBytes(16).toString('hex')
        statements.insertUser.run(id, name, email, hashPassword(password), role)
        const token = createSession(id)
        setSessionCookie(response, token)
        send(response, 201, { user: safeUser(statements.userById.get(id)) })
        return
      }

      if (method === 'POST' && route === '/api/auth/login') {
        const body = await readJson(request)
        const email = requiredText(body.email, 'Email', 254).toLowerCase()
        const password = requiredText(body.password, 'Password', 200)
        const account = statements.userByEmail.get(email)
        if (!account || !verifyPassword(password, account.password_hash)) {
          throw Object.assign(new Error('Email or password is incorrect'), { status: 401 })
        }
        const token = createSession(account.id)
        setSessionCookie(response, token)
        send(response, 200, { user: safeUser(statements.userById.get(account.id)) })
        return
      }

      if (method === 'POST' && route === '/api/auth/logout') {
        if (tokenHash) statements.deleteSession.run(tokenHash)
        clearSessionCookie(response)
        send(response, 200, { ok: true })
        return
      }

      if (method === 'GET' && route === '/api/session') {
        send(response, 200, { user })
        return
      }

      if (method === 'GET' && route === '/api/artisans') {
        const query = (url.searchParams.get('search') ?? '').trim().slice(0, 100)
        const category = (url.searchParams.get('category') ?? '').trim().slice(0, 60)
        const like = `%${query.replace(/[\\%_]/g, '\\$&')}%`
        const rows = statements.artisans.all(category, category, query, like, like, like, like)
        send(response, 200, { artisans: rows.map((row) => ({ ...safeUser(row), image: '', avatar: '' })) })
        return
      }

      if (method === 'GET' && route === '/api/saved') {
        requireRole(user, 'hirer')
        send(response, 200, { makerIds: statements.savedList.all(user.id).map((row) => row.maker_id) })
        return
      }

      const savedMatch = route.match(/^\/api\/saved\/([a-f0-9]+)$/)
      if (savedMatch && ['PUT', 'DELETE'].includes(method)) {
        requireRole(user, 'hirer')
        const makerId = savedMatch[1]
        if (!statements.isVerifiedMaker.get(makerId)) throw Object.assign(new Error('Maker not found'), { status: 404 })
        if (method === 'PUT') statements.saveMaker.run(user.id, makerId)
        else statements.unsaveMaker.run(user.id, makerId)
        send(response, 200, { makerIds: statements.savedList.all(user.id).map((row) => row.maker_id) })
        return
      }

      if (method === 'PUT' && route === '/api/profile') {
        requireRole(user, 'maker')
        const body = await readJson(request)
        const trade = requiredText(body.trade, 'Craft or trade', 100)
        const category = requiredText(body.category, 'Category', 60)
        const location = requiredText(body.location, 'Location', 120)
        const bio = requiredText(body.bio, 'About your work', 1200)
        const rate = body.rate === '' || body.rate == null ? null : Number(body.rate)
        if (rate !== null && (!Number.isSafeInteger(rate) || rate < 0 || rate > 100_000_000)) {
          throw Object.assign(new Error('Rate must be a non-negative whole number'), { status: 400 })
        }
        database.prepare('UPDATE users SET trade = ?, category = ?, location = ?, rate = ?, bio = ?, verified = 1 WHERE id = ?')
          .run(trade, category, location, rate, bio, user.id)
        send(response, 200, { user: safeUser(statements.userById.get(user.id)), note: 'Profile saved and published. Hirers can now discover your maker profile and portfolio.' })
        return
      }

      if (method === 'GET' && route === '/api/projects') {
        if (!user) throw Object.assign(new Error('Please sign in to continue'), { status: 401 })
        if (user.role === 'hirer') send(response, 200, { projects: statements.projectsForHirer.all(user.id) })
        else if (user.role === 'maker') send(response, 200, { projects: statements.projectsForMaker.all(user.id) })
        else send(response, 200, { projects: [] })
        return
      }

      if (method === 'POST' && route === '/api/projects') {
        requireRole(user, 'hirer')
        const body = await readJson(request)
        const makerId = requiredText(body.makerId, 'Maker', 64)
        const title = requiredText(body.title, 'Project title', 120)
        const description = requiredText(body.description, 'Project description', 2000)
        const budget = body.budget === '' || body.budget == null ? null : Number(body.budget)
        if (budget !== null && (!Number.isSafeInteger(budget) || budget < 0 || budget > 1_000_000_000)) {
          throw Object.assign(new Error('Budget must be a non-negative whole number'), { status: 400 })
        }
        if (!statements.isVerifiedMaker.get(makerId)) throw Object.assign(new Error('Maker not found'), { status: 404 })
        const id = randomBytes(16).toString('hex')
        statements.insertProject.run(id, user.id, makerId, title, description, budget)
        const conversation = getOrCreateConversation(user.id, makerId)
        statements.insertMessage.run(randomBytes(16).toString('hex'), conversation.id, user.id,
          `Project request: ${title}\n\n${description}${budget == null ? '' : `\n\nBudget: ₦${budget.toLocaleString()}`}`)
        send(response, 201, { project: { id, title, description, budget, status: 'pending' } })
        return
      }

      if (method === 'GET' && route === '/api/conversations') {
        if (!user || !['hirer', 'maker'].includes(user.role)) {
          throw Object.assign(new Error('Please sign in as a hirer or maker'), { status: user ? 403 : 401 })
        }
        send(response, 200, { conversations: statements.conversationsForUser.all(user.id, user.id) })
        return
      }

      if (method === 'POST' && route === '/api/conversations') {
        requireRole(user, 'hirer')
        const body = await readJson(request)
        const makerId = requiredText(body.makerId, 'Maker', 64)
        if (!statements.isVerifiedMaker.get(makerId)) throw Object.assign(new Error('Maker not found'), { status: 404 })
        const conversation = getOrCreateConversation(user.id, makerId)
        if (typeof body.message === 'string' && body.message.trim()) {
          const message = requiredText(body.message, 'Message', 2000)
          statements.insertMessage.run(randomBytes(16).toString('hex'), conversation.id, user.id, message)
        }
        send(response, 201, { conversation })
        return
      }

      const conversationMatch = route.match(/^\/api\/conversations\/([a-f0-9]{32})\/messages$/)
      if (conversationMatch && method === 'GET') {
        if (!user || !['hirer', 'maker'].includes(user.role)) {
          throw Object.assign(new Error('Please sign in as a hirer or maker'), { status: user ? 403 : 401 })
        }
        const conversationId = conversationMatch[1]
        if (!statements.conversationParticipant.get(conversationId, user.id, user.id)) {
          throw Object.assign(new Error('Conversation not found'), { status: 404 })
        }
        send(response, 200, { messages: statements.messagesForConversation.all(conversationId) })
        return
      }

      if (conversationMatch && method === 'POST') {
        if (!user || !['hirer', 'maker'].includes(user.role)) {
          throw Object.assign(new Error('Please sign in as a hirer or maker'), { status: user ? 403 : 401 })
        }
        const conversationId = conversationMatch[1]
        if (!statements.conversationParticipant.get(conversationId, user.id, user.id)) {
          throw Object.assign(new Error('Conversation not found'), { status: 404 })
        }
        const body = await readJson(request)
        const text = requiredText(body.message, 'Message', 2000)
        const id = randomBytes(16).toString('hex')
        statements.insertMessage.run(id, conversationId, user.id, text)
        send(response, 201, { message: { id, conversation_id: conversationId, sender_id: user.id, body: text, created_at: new Date().toISOString() } })
        return
      }

      if (method === 'GET' && route === '/api/portfolio') {
        const makerId = (url.searchParams.get('makerId') ?? '').trim()
        if (makerId && user?.role === 'maker' && user.id === makerId) {
          send(response, 200, { items: statements.portfolioForMaker.all(makerId).map(portfolioItem) })
          return
        }
        if (makerId && !statements.isVerifiedMaker.get(makerId)) {
          throw Object.assign(new Error('Maker not found'), { status: 404 })
        }
        const rows = makerId
          ? statements.portfolioForMaker.all(makerId)
          : statements.publicPortfolio.all()
        send(response, 200, { items: rows.map(portfolioItem) })
        return
      }

      if (method === 'POST' && route === '/api/portfolio') {
        requireRole(user, 'maker')
        if (statements.portfolioCount.get(user.id).count >= 20) {
          throw Object.assign(new Error('A portfolio can contain up to 20 projects'), { status: 409 })
        }
        const body = await readJson(request, 7_000_000)
        const title = requiredText(body.title, 'Project title', 120)
        const description = typeof body.description === 'string' ? body.description.trim() : ''
        if (description.length > 1000) throw Object.assign(new Error('Description must be at most 1000 characters'), { status: 400 })
        const { bytes, extension } = imageFromDataUrl(body.imageData)
        const id = randomBytes(16).toString('hex')
        const imageFile = `${id}.${extension}`
        writeFileSync(resolve(uploadDirectory, imageFile), bytes, { flag: 'wx' })
        try {
          database.prepare('INSERT INTO portfolio_items (id, maker_id, title, description, image_file) VALUES (?, ?, ?, ?, ?)')
            .run(id, user.id, title, description, imageFile)
        } catch (error) {
          unlinkSync(resolve(uploadDirectory, imageFile))
          throw error
        }
        const item = statements.portfolioForMaker.all(user.id).find((row) => row.id === id)
        send(response, 201, { item: portfolioItem(item) })
        return
      }

      const portfolioMatch = route.match(/^\/api\/portfolio\/([a-f0-9]{32})$/)
      if (method === 'DELETE' && portfolioMatch) {
        requireRole(user, 'maker')
        const item = statements.portfolioItemByOwner.get(portfolioMatch[1], user.id)
        if (!item) throw Object.assign(new Error('Portfolio project not found'), { status: 404 })
        statements.deletePortfolioItem.run(item.id, user.id)
        try {
          unlinkSync(resolve(uploadDirectory, item.image_file))
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
        }
        send(response, 200, { ok: true })
        return
      }

      if (method === 'GET' && route === '/api/jobs') {
        if (!user || !['hirer', 'maker'].includes(user.role)) {
          throw Object.assign(new Error('Please sign in as a hirer or maker'), { status: user ? 403 : 401 })
        }
        if (user.role === 'maker') send(response, 200, { jobs: statements.jobsForMaker.all(user.id) })
        else send(response, 200, { jobs: statements.jobsForHirer.all(user.id) })
        return
      }

      if (method === 'POST' && route === '/api/jobs') {
        requireRole(user, 'hirer')
        const body = await readJson(request)
        const title = requiredText(body.title, 'Job title', 120)
        const description = requiredText(body.description, 'Job description', 3000)
        const category = requiredText(body.category, 'Skill category', 80)
        const location = typeof body.location === 'string' ? body.location.trim().slice(0, 120) : ''
        const budget = body.budget === '' || body.budget == null ? null : Number(body.budget)
        if (budget !== null && (!Number.isSafeInteger(budget) || budget < 0 || budget > 1_000_000_000)) {
          throw Object.assign(new Error('Budget must be a non-negative whole number'), { status: 400 })
        }
        const id = randomBytes(16).toString('hex')
        statements.insertJob.run(id, user.id, title, description, category, location, budget)
        send(response, 201, { job: { id, hirer_id: user.id, title, description, category, location, budget, status: 'open' } })
        return
      }

      const jobMatch = route.match(/^\/api\/jobs\/([a-f0-9]{32})$/)
      if (jobMatch && method === 'DELETE') {
        requireRole(user, 'hirer')
        const result = statements.closeJob.run(jobMatch[1], user.id)
        if (result.changes === 0) throw Object.assign(new Error('Open job not found'), { status: 404 })
        send(response, 200, { ok: true })
        return
      }

      const applicationsForJobMatch = route.match(/^\/api\/jobs\/([a-f0-9]{32})\/applications$/)
      if (applicationsForJobMatch && method === 'GET') {
        requireRole(user, 'hirer')
        const job = statements.jobById.get(applicationsForJobMatch[1])
        if (!job || job.hirer_id !== user.id) throw Object.assign(new Error('Job not found'), { status: 404 })
        send(response, 200, { applications: statements.applicationsForHirer.all(user.id).filter((item) => item.job_id === job.id) })
        return
      }

      if (applicationsForJobMatch && method === 'POST') {
        requireRole(user, 'maker')
        if (!user.verified) throw Object.assign(new Error('Your maker profile must be verified before applying'), { status: 403 })
        const job = statements.jobById.get(applicationsForJobMatch[1])
        if (!job || job.status !== 'open') throw Object.assign(new Error('This job is no longer open'), { status: 404 })
        const body = await readJson(request)
        const message = requiredText(body.message, 'Application message', 2000)
        const id = randomBytes(16).toString('hex')
        try {
          statements.insertApplication.run(id, job.id, user.id, message)
        } catch (error) {
          if (error.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE'
            || error.message?.includes('UNIQUE constraint failed: job_applications.job_id, job_applications.maker_id')) {
            throw Object.assign(new Error('You have already applied to this job'), { status: 409 })
          }
          throw error
        }
        send(response, 201, { application: { id, job_id: job.id, message, status: 'pending' } })
        return
      }

      if (method === 'GET' && route === '/api/job-applications') {
        if (!user || !['hirer', 'maker'].includes(user.role)) {
          throw Object.assign(new Error('Please sign in as a hirer or maker'), { status: user ? 403 : 401 })
        }
        const applications = user.role === 'maker'
          ? statements.applicationsForMaker.all(user.id)
          : statements.applicationsForHirer.all(user.id)
        send(response, 200, { applications })
        return
      }

      const applicationMatch = route.match(/^\/api\/job-applications\/([a-f0-9]{32})$/)
      if (method === 'PATCH' && applicationMatch) {
        requireRole(user, 'hirer')
        const body = await readJson(request)
        if (!['accepted', 'declined'].includes(body.status)) {
          throw Object.assign(new Error('Choose a valid application status'), { status: 400 })
        }
        const application = statements.applicationById.get(applicationMatch[1])
        if (!application || application.hirer_id !== user.id) throw Object.assign(new Error('Application not found'), { status: 404 })
        const result = statements.updateApplication.run(body.status, application.id)
        if (result.changes === 0) throw Object.assign(new Error('This application has already been reviewed'), { status: 409 })
        if (body.status === 'accepted') {
          const conversation = getOrCreateConversation(user.id, application.maker_id)
          statements.insertMessage.run(randomBytes(16).toString('hex'), conversation.id, user.id,
            `Your application for "${application.job_title}" has been accepted. Let's discuss the next steps.`)
        }
        send(response, 200, { ok: true })
        return
      }

      const projectMatch = route.match(/^\/api\/projects\/([a-f0-9]+)$/)
      if (method === 'PATCH' && projectMatch) {
        requireRole(user, 'maker')
        const body = await readJson(request)
        if (!['accepted', 'declined', 'completed'].includes(body.status)) {
          throw Object.assign(new Error('Choose a valid project status'), { status: 400 })
        }
        const result = statements.updateProjectStatus.run(body.status, projectMatch[1], user.id)
        if (result.changes === 0) throw Object.assign(new Error('Project not found'), { status: 404 })
        send(response, 200, { ok: true })
        return
      }

      if (method === 'GET' && route === '/api/admin/summary') {
        requireRole(user, 'admin')
        send(response, 200, { summary: statements.adminSummary.get() })
        return
      }

      if (method === 'GET' && route === '/api/admin/users') {
        requireRole(user, 'admin')
        send(response, 200, { users: statements.adminUsers.all().map(safeUser) })
        return
      }

      const verifyMatch = route.match(/^\/api\/admin\/makers\/([a-f0-9]+)\/verification$/)
      if (method === 'PATCH' && verifyMatch) {
        requireRole(user, 'admin')
        const body = await readJson(request)
        if (typeof body.verified !== 'boolean') throw Object.assign(new Error('verified must be true or false'), { status: 400 })
        const result = statements.verifyMaker.run(Number(body.verified), verifyMatch[1])
        if (result.changes === 0) throw Object.assign(new Error('Maker not found'), { status: 404 })
        send(response, 200, { ok: true })
        return
      }

      if (serveFrontend && method === 'GET' && !route.startsWith('/api/')) {
        let filePath
        try {
          const requestedPath = decodeURIComponent(route)
          filePath = resolve(frontendDirectory, `.${requestedPath === '/skillbridge-offline-v1' ? '/skillbridge-offline-v1.html' : requestedPath}`)
        } catch {
          send(response, 400, { error: 'Invalid URL path' })
          return
        }

        if (filePath !== frontendDirectory && !filePath.startsWith(`${frontendDirectory}${sep}`)) {
          send(response, 400, { error: 'Invalid URL path' })
          return
        }

        try {
          if (statSync(filePath).isDirectory()) filePath = resolve(filePath, 'index.html')
        } catch {
          if (!extname(route)) filePath = resolve(frontendDirectory, 'index.html')
        }

        try {
          const contents = readFileSync(filePath)
          const contentType = {
            '.css': 'text/css; charset=utf-8',
            '.html': 'text/html; charset=utf-8',
            '.ico': 'image/x-icon',
            '.js': 'text/javascript; charset=utf-8',
            '.json': 'application/json; charset=utf-8',
            '.png': 'image/png',
            '.svg': 'image/svg+xml',
            '.webp': 'image/webp',
            '.webmanifest': 'application/manifest+json; charset=utf-8',
          }[extname(filePath)] ?? 'application/octet-stream'
          const cacheControl = ['/service-worker.js', '/manifest.webmanifest', '/skillbridge-offline-v1.html', '/index.html'].includes(route) || !extname(route)
            ? 'no-cache'
            : 'public, max-age=31536000, immutable'
          response.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': cacheControl,
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
          })
          response.end(contents)
          return
        } catch {
          send(response, 404, { error: 'Page not found' })
          return
        }
      }

      send(response, 404, { error: 'API route not found' })
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500
      if (status >= 500) console.error(error)
      send(response, status, { error: status === 500 ? 'Something went wrong' : error.message })
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3001)
  const server = createApiServer()
  const host = process.env.SABI_SERVE_FRONTEND === 'true' ? '0.0.0.0' : '127.0.0.1'
  server.listen(port, host, () => console.log(`SkillBridge server ready at http://${host}:${port}`))
}
