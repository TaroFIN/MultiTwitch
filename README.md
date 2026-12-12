# Mixcast

Mixcast is a Vue 3 + TypeScript multi-stream viewer with an Express API for Twitch OAuth and followed live channels.

## Windows 本機使用

安裝 Node.js LTS 後，在專案資料夾雙擊 `Mixcast.cmd`。啟動檔會在缺少 `node_modules` 時安裝套件，在缺少 `dist/index.html` 時建置網頁。平常啟動會直接使用已建置的網頁，並自動開啟 [Mixcast](http://localhost:3001)。不需要開啟 VS Code。

使用時可最小化命令提示字元視窗。關閉它會停止服務，重開後需要重新登入。重複雙擊啟動檔會再次開啟原有服務的網頁。如果正在執行 `npm run dev`，請先按 Ctrl+C 停止它，以釋放連接埠 3001。

網頁與 API 都在本機執行。Twitch 登入、直播、追蹤清單及聊天室仍需要網路。已有 Twitch 設定的使用者可沿用原本的 `.env` 和回呼網址。修改前端原始碼後，請執行一次 `npm.cmd run build` 並重新整理網頁。

## Development and Twitch setup

1. Register a Confidential Twitch application and add `http://localhost:3001/api/auth/twitch/callback` as its **OAuth Redirect URL**. [Twitch Developer Console](https://dev.twitch.tv/console/apps)
2. Create `.env` in the project root and set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` using the values from the Twitch application. Keep the client secret in this local file, which Git ignores.
3. Run `npm run dev` and open `http://localhost:5173`. Click **使用 Twitch 登入** and authorize Mixcast. Your avatar, display name, and Twitch username appear in the header, and the sidebar shows followed channels that are live.

Restart the dev server after changing `.env`. Use the same hostname for the app and the callback so the browser can share the session cookie. Vite proxies `/api` to `API_PORT`, and `API_BASE_URL` determines the callback URL registered with Twitch.

The viewer works with the Quick Add field before setup. Twitch embeds require the app's current hostname in their `parent` parameter and may be affected by browser privacy or embed restrictions.

Mixcast requests `user:read:follows`. Express keeps Twitch tokens in the server-side session, validates them and refreshes expired tokens. The development session store is in memory, so restarting the API signs users out. For deployment, configure HTTPS, a strong `SESSION_SECRET`, and a persistent session store.

.env is not included in this repo, need to add manually.
