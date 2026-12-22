// A tiny local web server: static files plus one stream of world changes. Read-only.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const WEB = fileURLToPath(new URL('../web/', import.meta.url))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' }

export function serve(world, port) {
  const server = http.createServer((req, res) => {
    // Only this machine, and only pages we served: a web page elsewhere cannot read your repos.
    const host = (req.headers.host || '').replace(/:\d+$/, '')
    const site = req.headers['sec-fetch-site']
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host) || req.method !== 'GET') { res.writeHead(403).end(); return }
    let pathname
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname) } catch { res.writeHead(400).end(); return }
    if (pathname === '/api/stream') {
      if (site && site !== 'same-origin') { res.writeHead(403).end(); return }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      const send = (m) => res.write(`data: ${JSON.stringify(m)}\n\n`)
      world.snapshot().forEach(send)
      world.listeners.add(send)
      const beat = setInterval(() => res.write(': \n\n'), 20000)
      req.on('close', () => { clearInterval(beat); world.listeners.delete(send) })
      return
    }
    const file = path.join(WEB, path.normalize(pathname === '/' ? 'index.html' : pathname))
    if (!file.startsWith(WEB) || !TYPES[path.extname(file)]) { res.writeHead(404).end(); return }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'" }).end(body)
    })
  })
  return new Promise((resolve, reject) => {
    let tries = 0
    server.on('error', (e) => { if (e.code === 'EADDRINUSE' && tries++ < 20) server.listen(port + tries, '127.0.0.1'); else reject(e) })
    server.on('listening', () => resolve(server))
    server.listen(port, '127.0.0.1')
  })
}
