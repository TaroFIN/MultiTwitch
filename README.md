# Mixcast

Mixcast is a Vue 3 + TypeScript multi-stream viewer with an Express API for Twitch OAuth and followed live channels.

## Windows 本機使用

在已建置的專案資料夾雙擊 **`Mixcast.exe`**，就會用預設瀏覽器開啟 [Mixcast](http://localhost:3001)。本機服務會在背景執行，不會開啟命令提示字元或 VS Code。請保留 Node.js 和專案資料夾。若想從桌面啟動，可為 `Mixcast.exe` 建立捷徑。

- 關閉瀏覽器分頁後，服務仍會執行。再次雙擊 `Mixcast.exe` 或 Windows 通知區域的紫色 Mixcast 圖示即可重新開啟網頁。
- 要完全關閉，請在通知區域的圖示按右鍵，選擇「結束 Mixcast」。下次啟動時需重新登入 Twitch。
- 如果先前已用 `Mixcast.cmd` 或 `npm run dev` 啟動，請先關閉原本的命令視窗，再改用 `Mixcast.exe`。

網頁與 API 都在本機執行。Twitch 登入、直播、追蹤清單及聊天室仍需要網路。已有 Twitch 設定的使用者可沿用原本的 `.env` 和回呼網址。修改前端原始碼後，請執行一次 `npm.cmd run build` 並重新整理網頁。

從原始碼首次建置時，請在 Windows 安裝 Node.js LTS，依序執行 `npm.cmd ci`、`npm.cmd run build:windows`。這會建置網頁並使用 .NET Framework 的 C# 編譯器產生 `Mixcast.exe`。更新啟動程式前請先結束 Mixcast。

## Development and Twitch setup

1. Register a Confidential Twitch application and add `http://localhost:3001/api/auth/twitch/callback` as its **OAuth Redirect URL**. [Twitch Developer Console](https://dev.twitch.tv/console/apps)
2. Create `.env` in the project root and set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` using the values from the Twitch application. Keep the client secret in this local file, which Git ignores.
3. Run `npm run dev` and open `http://localhost:5173`. Click **使用 Twitch 登入** and authorize Mixcast. Your avatar, display name, and Twitch username appear in the header, and the sidebar shows followed channels that are live.

Restart the dev server after changing `.env`. Use the same hostname for the app and the callback so the browser can share the session cookie. Vite proxies `/api` to `API_PORT`, and `API_BASE_URL` determines the callback URL registered with Twitch.

The viewer works with the Quick Add field before setup. Twitch embeds require the app's current hostname in their `parent` parameter and may be affected by browser privacy or embed restrictions.

Mixcast requests `user:read:follows`. Express keeps Twitch tokens in the server-side session, validates them and refreshes expired tokens. The development session store is in memory, so restarting the API signs users out. For deployment, configure HTTPS, a strong `SESSION_SECRET`, and a persistent session store.

.env is not included in this repo, need to add manually.
