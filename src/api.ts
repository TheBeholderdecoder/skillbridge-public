export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause
    const message = 'Could not connect to SkillBridge. Check your connection.'
    if (path === '/api/auth/register') {
      throw new Error(`${message} If you already submitted this form, try signing in before creating an account again.`)
    }
    if (options.method?.toUpperCase() === 'POST' && path !== '/api/auth/login' && path !== '/api/auth/logout') {
      throw new Error(`${message} Your submission may have succeeded; check before sending it again.`)
    }
    throw new Error(`${message} Please try again.`)
  }

  let result: T & { error?: string }
  try {
    result = await response.json() as T & { error?: string }
  } catch {
    throw new Error(response.ok ? 'The server returned an invalid response.' : `Request failed (${response.status}).`)
  }
  if (!response.ok) throw new Error(result?.error || `Request failed (${response.status})`)
  return result
}
