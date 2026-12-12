# Mixcast

Mixcast is a Vue 3 + TypeScript multi-stream viewer with an Express API for Twitch OAuth and followed live channels.

## Run locally

1. Register a Confidential Twitch application and add `http://localhost:3001/api/auth/twitch/callback` as its **OAuth Redirect URL**. [Twitch Developer Console](https://dev.twitch.tv/console/apps)
2. Copy `.env.example` to `.env` and set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` using the values from the Twitch application. Keep the client secret in this local file, which Git ignores.
3. Run `npm run dev` and open `http://localhost:5173`. Click **使用 Twitch 登入** and authorize Mixcast. Your avatar, display name, and Twitch username appear in the header, and the sidebar shows followed channels that are live.

Restart the dev server after changing `.env`. Use the same hostname for the app and the callback so the browser can share the session cookie. Vite proxies `/api` to `API_PORT`, and `API_BASE_URL` determines the callback URL registered with Twitch.

The viewer works with the Quick Add field before setup. Twitch embeds require the app's current hostname in their `parent` parameter and may be affected by browser privacy or embed restrictions.

Mixcast requests `user:read:follows`. Express keeps Twitch tokens in the server-side session, validates them and refreshes expired tokens. The development session store is in memory, so restarting the API signs users out. For deployment, configure HTTPS, a strong `SESSION_SECRET`, and a persistent session store.

.env is not included in this repo, need to add manually.
