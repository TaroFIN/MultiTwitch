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

export async function fetchTwitchFollowedLive({ accessToken, profile }) {
  const params = new URLSearchParams({ user_id: profile.id, first: '100' })
  const channels = new Map()
  let cursor

  do {
    const { data, pagination } = await helix(`/streams/followed?${params}`, accessToken)
    if (data.length) {
      const userParams = new URLSearchParams(data.map((stream) => ['id', stream.user_id]))
      const { data: users } = await helix(`/users?${userParams}`, accessToken)
      const images = new Map(users.map((user) => [user.id, user.profile_image_url]))

      for (const stream of data) {
        channels.set(stream.user_id, {
          id: stream.user_id,
          login: stream.user_login,
          name: stream.user_name,
          game: stream.game_name,
          title: stream.title,
          viewers: stream.viewer_count,
          thumbnail: images.get(stream.user_id) || '',
        })
      }
    }
    cursor = pagination?.cursor
    if (cursor) params.set('after', cursor)
  } while (cursor)

  return [...channels.values()]
}
