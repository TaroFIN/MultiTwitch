import express from 'express'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export async function serveLocal(app, port, openBrowser) {
  const url = `http://localhost:${port}`
  const desktop = process.argv.includes('--desktop')

  function ready(server) {
    if (desktop) {
      // Only the launcher that started this server owns its lifetime.
      if (server) {
        process.stdin.once('end', () => {
          server.close()
          server.closeAllConnections()
        })
        process.stdin.resume()
      }
      console.log(`${server ? 'READY' : 'REUSE'} ${port}`)
      return
    }
    console.log(server
      ? `Mixcast 已啟動，網址為 ${url}\n使用時請保留此視窗，關閉視窗即可停止。`
      : `Mixcast 已在執行中，網址為 ${url}`)
    if (!openBrowser) return
    execFile('cmd.exe', ['/d', '/c', 'start', '', url], { windowsHide: true }, (error) => {
      if (error) console.error(`請在瀏覽器開啟 ${url}`)
    })
  }

  // Windows can allow a loopback listener alongside a wildcard listener on the same port.
  async function checkExistingServer() {
    const existing = await fetch(url, {
      method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(1000),
    }).catch(() => null)
    if (!existing) return false
    if (existing.headers.get('X-Mixcast-Local') === '1') {
      ready()
    } else {
      console.error(`連接埠 ${port} 已被占用。若正在執行 npm run dev，請先將它停止。`)
      process.exitCode = 1
    }
    return true
  }

  if (await checkExistingServer()) return

  app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url)), {
    setHeaders: (response) => response.set('X-Mixcast-Local', '1'),
  }))
  const server = app.listen(port, 'localhost', async (error) => {
    if (error) {
      // Two launches can both finish the initial check before either starts listening.
      if (error.code === 'EADDRINUSE' && await checkExistingServer()) return
      console.error('Mixcast 無法啟動', error.message)
      process.exitCode = 1
      return
    }
    ready(server)
  })
}
