import 'dotenv/config'

const clientId = process.env.TWITCH_CLIENT_ID?.trim()
const clientSecret = process.env.TWITCH_CLIENT_SECRET?.trim()
const oauthUrl = 'https://id.twitch.tv/oauth2'
const followsScope = 'user:read:follows'

export const twitchConfigured = Boolean(clientId && clientSecret)

export class TwitchConnectionError extends Error {
  constructor(error) {
    super('Unable to connect to Twitch', { cause: error })
    this.code = error.cause?.code ?? error.name
  }
}

export function twitchAuthorizeUrl(redirectUri, state) {
  const url = new URL(`${oauthUrl}/authorize`)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: followsScope,
    state,
  }).toString()
  return url.toString()
}

async function twitchRequest(url, options) {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch((error) => { throw new TwitchConnectionError(error) })
  if (!response.ok) {
    const error = new Error(`Twitch returned HTTP ${response.status}`)
    error.status = response.status
    throw error
  }
  return response.json()
}

function helix(path, accessToken) {
  return twitchRequest(`https://api.twitch.tv/helix${path}`, {
    headers: {
      'Client-Id': clientId,
      Authorization: `Bearer ${accessToken}`,
    },
  })
}

async function requestTokens(params) {
  const { access_token: accessToken, refresh_token: refreshToken } = await twitchRequest(`${oauthUrl}/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
  })
  if (!accessToken || !refreshToken) throw new Error('Twitch did not return both OAuth tokens')
  return { accessToken, refreshToken }
}

export function exchangeTwitchCode(code, redirectUri) {
  return requestTokens({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
}

export async function refreshTwitchTokens(refreshToken) {
  try {
    return await requestTokens({ grant_type: 'refresh_token', refresh_token: refreshToken })
  } catch (error) {
    if (error.status === 400 || error.status === 401) return null
    throw error
  }
}

export async function validateTwitchToken(accessToken) {
  try {
    return await twitchRequest(`${oauthUrl}/validate`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  } catch (error) {
    if (error.status === 401) return null
    throw error
  }
}

export function isTwitchIdentity(identity, userId) {
  return Boolean(userId && identity?.user_id === userId && identity.client_id === clientId && identity.scopes?.includes(followsScope))
}

export async function fetchTwitchProfile(accessToken) {
  const { data } = await helix('/users', accessToken)
  const user = data?.[0]
  if (!user?.id || !user.login) throw new Error('Twitch did not return a user profile')
  return { id: user.id, login: user.login, name: user.display_name || user.login, image: user.profile_image_url || '' }
}

// Cache only public avatars. Every refresh still fetches live status and viewer counts.
const avatars = new Map()
const avatarLifetime = 15 * 60 * 1000

async function loadAvatars(channels, accessToken) {
  const now = Date.now()
  for (const [id, avatar] of avatars) {
    if (avatar.expiresAt <= now) avatars.delete(id)
  }
  const missing = [...channels.keys()].filter((id) => !avatars.has(id))
  for (let i = 0; i < missing.length; i += 100) {
    const params = new URLSearchParams(missing.slice(i, i + 100).map((id) => ['id', id]))
    const { data } = await helix(`/users?${params}`, accessToken)
    for (const user of data) {
      avatars.set(user.id, { url: user.profile_image_url, expiresAt: now + avatarLifetime })
    }
  }
}

export async function fetchTwitchFollowedLive({ accessToken, profile }) {
  const params = new URLSearchParams({ user_id: profile.id, first: '100' })
  const channels = new Map()
  let cursor

  do {
    const { data, pagination } = await helix(`/streams/followed?${params}`, accessToken)
    for (const stream of data) {
      if (stream.type !== 'live') continue
      channels.set(stream.user_id, {
        id: stream.user_id,
        streamId: stream.id,
        login: stream.user_login,
        name: stream.user_name,
        game: stream.game_name,
        title: stream.title,
        viewers: stream.viewer_count,
      })
    }
    cursor = pagination?.cursor
    if (cursor) params.set('after', cursor)
  } while (cursor)

  try {
    await loadAvatars(channels, accessToken)
  } catch (error) {
    console.warn('Failed to load Twitch avatars:', error.message)
  }
  return [...channels.values()].map((channel) => ({
    ...channel, thumbnail: avatars.get(channel.id)?.url || '',
  }))
}
