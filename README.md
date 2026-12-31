# Mixcast

Mixcast is a Vue 3 + TypeScript multi-stream viewer with an Express API for Twitch OAuth and followed live channels.

## Windows 本機使用

在已建置的專案資料夾雙擊 **`Mixcast.exe`**，就會用預設瀏覽器開啟 [Mixcast](http://localhost:3001)。本機服務會在背景執行，不會開啟命令提示字元或 VS Code。請保留 Node.js 和專案資料夾。若想從桌面啟動，可為 `Mixcast.exe` 建立捷徑。

- 關閉瀏覽器分頁後，服務仍會執行。再次雙擊 `Mixcast.exe` 或 Windows 通知區域的紫色 Mixcast 圖示即可重新開啟網頁。
- 要完全關閉，請在通知區域的圖示按右鍵，選擇「結束 Mixcast」。下次啟動時需重新登入 Twitch。
- 如果先前已用 `Mixcast.cmd` 或 `npm run dev` 啟動，請先關閉原本的命令視窗，再改用 `Mixcast.exe`。

網頁與 API 都在本機執行。Twitch 登入、直播、追蹤清單及聊天室仍需要網路。已有 Twitch 設定的使用者可沿用原本的 `.env` 和回呼網址。

首次從 Git 下載專案時，請安裝 Node.js LTS 並在專案資料夾執行 `npm.cmd ci`。若要重新建置網頁和 `Mixcast.exe`，請先結束 Mixcast，再執行 `npm.cmd run build:windows`。此指令會使用 .NET Framework 的 C# 編譯器。

### 主看與自動續播

- 將游標移到直播上，按右上角的「主看」，該頻道就會在獨立的主看頁填滿播放區。上方的「九格」和「主看」可來回切換，原有的分頁和頻道順序會保留。
- 在九格頁選另一台「主看」即可替換。按同一台的「取消主看」或主看頻道下線時，會回到九格頁。
- 前景和背景的直播暫停時都會嘗試自動續播，包括手動暫停。若瀏覽器阻擋播放，可以點一下頁面重試。要停止觀看某個頻道，請按該播放器右上角的「×」。

### 在不同電腦間同步前端

`Mixcast.exe` 會讀取 Git 追蹤的 `dist/`。在其他電腦上拉取更新後，重新整理網頁即可載入新版前端。若 `package-lock.json` 也有變動，請先結束 Mixcast，執行 `npm.cmd ci` 後再啟動。

修改前端原始碼後，請先執行 `npm.cmd run build`，再將原始碼與 `dist/` 的變更一併提交並推送。使用命令列時，`git add -A -- dist/` 會同時納入新檔及舊檔的刪除。

## Development and Twitch setup

1. Register a Confidential Twitch application and add `http://localhost:3001/api/auth/twitch/callback` as its **OAuth Redirect URL**. [Twitch Developer Console](https://dev.twitch.tv/console/apps)
2. Create `.env` in the project root and set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` using the values from the Twitch application. Keep the client secret in this local file, which Git ignores.
3. Run `npm run dev` and open `http://localhost:5173`. Click **使用 Twitch 登入** and authorize Mixcast. Your avatar, display name, and Twitch username appear in the header, and the sidebar shows followed channels that are live.

Restart the dev server after changing `.env`. Use the same hostname for the app and the callback so the browser can share the session cookie. Vite proxies `/api` to `API_PORT`, and `API_BASE_URL` determines the callback URL registered with Twitch.

The viewer works with the Quick Add field before setup. Twitch embeds require the app's current hostname in their `parent` parameter and may be affected by browser privacy or embed restrictions.

Mixcast requests `user:read:follows`. Express keeps Twitch tokens in the server-side session, validates them and refreshes expired tokens. The development session store is in memory, so restarting the API signs users out. For deployment, configure HTTPS, a strong `SESSION_SECRET`, and a persistent session store.

.env is not included in this repo, need to add manually.
