import 'dotenv/config'
import express from 'express'
import session from 'express-session'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { serveLocal } from './local.js'
import {
  TwitchConnectionError,
  exchangeTwitchCode,
  fetchTwitchFollowedLive,
  fetchTwitchProfile,
  isTwitchIdentity,
  refreshTwitchTokens,
  twitchAuthorizeUrl,
  twitchConfigured,
  validateTwitchToken,
} from './twitch.js'

const app = express()
const port = Number(process.env.API_PORT || 3001)
const localMode = process.argv.includes('--local')
const localUrl = `http://localhost:${port}`
const apiBaseUrl = localMode ? localUrl : (process.env.API_BASE_URL || localUrl).replace(/\/+$/, '')
const callbackUrl = `${apiBaseUrl}/api/auth/twitch/callback`
const appUrl = new URL(localMode ? localUrl : process.env.APP_BASE_URL || 'http://localhost:5173')
const cookieName = 'mixcast.sid'
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: !localMode && process.env.NODE_ENV === 'production' }
const oauthStateLifetime = 10 * 60 * 1000
const validationSweepInterval = 60 * 1000
const sessionStore = new session.MemoryStore()
const readSession = promisify(sessionStore.get.bind(sessionStore))
const writeSession = promisify(sessionStore.set.bind(sessionStore))
const listSessions = promisify(sessionStore.all.bind(sessionStore))
const sessionOperations = new Map()

app.set('trust proxy', 1)
app.use('/api', (request, response, next) => {
  response.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  next()
})
app.use('/api', session({
  name: cookieName,
  secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 },
}))

function withSession(sessionId, operation) {
  // Serialize updates so a refresh cannot overwrite another refresh or undo logout.
  const previous = sessionOperations.get(sessionId) ?? Promise.resolve()
  const current = previous.then(operation, operation)
  sessionOperations.set(sessionId, current)
  return current.finally(() => {
    if (sessionOperations.get(sessionId) === current) sessionOperations.delete(sessionId)
  })
}

function isValidState(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false
  const expectedBuffer = Buffer.from(expected)
  const actualBuffer = Buffer.from(actual)
  return expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer)
}

function redirectToApp(response, authError) {
  const url = new URL(appUrl)
  if (authError) url.searchParams.set('authError', authError)
  return response.redirect(url.toString())
}

function nextValidationAt(identity) {
  const maxAge = 60 * 60 * 1000 - validationSweepInterval
  return Date.now() + Math.min(identity.expires_in * 1000, maxAge)
}

function getTwitchAccount(sessionId, rejectedToken) {
  return withSession(sessionId, async () => {
    const stored = await readSession(sessionId)
    const account = stored?.twitchAccount
    if (!account) return null

    const rejected = rejectedToken === account.accessToken
    if (!rejected && Date.now() < account.validateAt) return account

    let identity = rejected ? null : await validateTwitchToken(account.accessToken)
    if (!identity) {
      const tokens = await refreshTwitchTokens(account.refreshToken)
      if (tokens) {
        // Twitch may rotate the refresh token. Save it before another request to Twitch.
        Object.assign(account, tokens, { validateAt: 0 })
        await writeSession(sessionId, stored)
        identity = await validateTwitchToken(account.accessToken)
      }
    }

    if (isTwitchIdentity(identity, account.profile.id)) {
      account.validateAt = nextValidationAt(identity)
    } else {
      delete stored.twitchAccount
    }
    await writeSession(sessionId, stored)
    return stored.twitchAccount ?? null
  })
}

app.get('/api/me', async (request, response) => {
  try {
    const account = request.session.twitchAccount ? await getTwitchAccount(request.sessionID) : null
    return response.json({ configured: twitchConfigured, authenticated: Boolean(account), profile: account?.profile ?? null })
  } catch (error) {
    console.error('Twitch session check failed:', error.message)
    return response.status(502).json({ error: 'Unable to check Twitch session' })
  }
})

app.get('/api/auth/twitch', (request, response) => {
  if (!twitchConfigured) return response.status(503).json({ error: 'Set TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env' })

  return withSession(request.sessionID, async () => {
    try {
      if ((await readSession(request.sessionID))?.twitchAccount) return redirectToApp(response)

      await promisify(request.session.regenerate).call(request.session)
      const state = randomBytes(32).toString('hex')
      request.session.twitchOAuth = { state, expiresAt: Date.now() + oauthStateLifetime }
      await promisify(request.session.save).call(request.session)
      return response.redirect(twitchAuthorizeUrl(callbackUrl, state))
    } catch (error) {
      console.error('Twitch OAuth could not start:', error.message)
      return redirectToApp(response, 'failed')
    }
  })
})

app.get('/api/auth/twitch/callback', (request, response) => {
  if (!twitchConfigured) return redirectToApp(response, 'config')

  const sessionId = request.sessionID
  return withSession(sessionId, async () => {
    try {
      const { code, state, error } = request.query
      const stored = await readSession(sessionId)
      const challenge = stored?.twitchOAuth
      if (!challenge || challenge.expiresAt <= Date.now() || !isValidState(challenge.state, state)) {
        return redirectToApp(response, 'state')
      }
      delete stored.twitchOAuth
      await writeSession(sessionId, stored)

      if (error === 'access_denied') return redirectToApp(response, 'denied')
      if (error || typeof code !== 'string' || !code) return redirectToApp(response, 'failed')

      const tokens = await exchangeTwitchCode(code, callbackUrl)
      const [identity, profile] = await Promise.all([
        validateTwitchToken(tokens.accessToken),
        fetchTwitchProfile(tokens.accessToken),
      ])
      if (!isTwitchIdentity(identity, profile.id)) throw new Error('Twitch did not confirm the user or authorization scope')

      await promisify(request.session.regenerate).call(request.session)
      request.session.twitchAccount = { ...tokens, profile, validateAt: nextValidationAt(identity) }
      await promisify(request.session.save).call(request.session)
      return redirectToApp(response)
    } catch (error) {
      if (error instanceof TwitchConnectionError) {
        console.error('Twitch OAuth connection failed:', error.code)
        return redirectToApp(response, 'network')
      }
      console.error('Twitch OAuth callback failed:', error.message)
      return redirectToApp(response, 'failed')
    }
  })
})

async function getFollowedLive(sessionId) {
  const account = await getTwitchAccount(sessionId)
  if (!account) return null

  try {
    return await fetchTwitchFollowedLive(account)
  } catch (error) {
    if (error.status !== 401) throw error
    const refreshed = await getTwitchAccount(sessionId, account.accessToken)
    return refreshed ? fetchTwitchFollowedLive(refreshed) : null
  }
}

app.get('/api/followed-live', async (request, response) => {
  try {
    const channels = request.session.twitchAccount ? await getFollowedLive(request.sessionID) : null
    if (!channels) return response.status(401).json({ error: 'Sign in with Twitch to view followed channels' })
    return response.json(channels)
  } catch (error) {
    console.error('Failed to fetch followed live channels:', error.message)
    return response.status(502).json({ error: 'Unable to load live channels from Twitch' })
  }
})

app.post('/api/logout', (request, response) => withSession(request.sessionID, async () => {
  try {
    await promisify(request.session.destroy).call(request.session)
    response.clearCookie(cookieName, cookieOptions)
    return response.status(204).end()
  } catch (error) {
    console.error('Twitch logout failed:', error.message)
    return response.status(500).json({ error: 'Unable to end session' })
  }
}))

if (twitchConfigured) {
  setInterval(async () => {
    try {
      for (const [id, stored] of Object.entries(await listSessions())) {
        if (stored.twitchAccount?.validateAt <= Date.now()) {
          void getTwitchAccount(id).catch((error) => console.error('Twitch session check failed:', error.message))
        }
      }
    } catch (error) {
      console.error('Unable to list Twitch sessions:', error.message)
    }
  }, validationSweepInterval).unref()
}

if (localMode) {
  await serveLocal(app, port, process.argv.includes('--open'))
} else {
  app.listen(port, (error) => {
    if (error) {
      console.error('Mixcast API could not start:', error.message)
      process.exitCode = 1
      return
    }
    console.log(`Mixcast API listening on ${localUrl}${twitchConfigured ? '' : ' (Twitch OAuth credentials not set)'}`)
  })
}
