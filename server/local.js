import express from 'express'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export async function serveLocal(app, port, openBrowser) {
  const url = `http://localhost:${port}`

  function openPage() {
    if (!openBrowser) return
    execFile('cmd.exe', ['/d', '/c', 'start', '', url], { windowsHide: true }, (error) => {
      if (error) console.error(`請在瀏覽器開啟 ${url}`)
    })
  }

  // Windows can allow a loopback listener alongside a wildcard listener on the same port.
  const existing = await fetch(url, {
    method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(1000),
  }).catch(() => null)
  if (existing) {
    if (existing.headers.get('X-Mixcast-Local') === '1') {
      console.log(`Mixcast 已在執行中，網址為 ${url}`)
      openPage()
    } else {
      console.error(`連接埠 ${port} 已被占用。若正在執行 npm run dev，請先將它停止。`)
      process.exitCode = 1
    }
    return
  }

  app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url)), {
    setHeaders: (response) => response.set('X-Mixcast-Local', '1'),
  }))
  app.listen(port, 'localhost', (error) => {
    if (error) {
      console.error('Mixcast 無法啟動', error.message)
      process.exitCode = 1
      return
    }
    console.log(`Mixcast 已啟動，網址為 ${url}\n使用時請保留此視窗，關閉視窗即可停止。`)
    openPage()
  })
}
