import { createServer as createViteServer } from 'vite'
import { createApiServer } from './index.mjs'

const api = createApiServer()
await new Promise((resolve, reject) => {
  api.once('error', reject)
  api.listen(3001, '127.0.0.1', resolve)
})

const vite = await createViteServer({
  server: {
    host: '0.0.0.0',
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
})

try {
  await vite.listen()
  vite.printUrls()
} catch (error) {
  await new Promise((resolve) => api.close(resolve))
  throw error
}

async function shutdown() {
  await vite.close()
  await new Promise((resolve) => api.close(resolve))
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
