// Minimal Chrome DevTools Protocol client for a DocuEdit dev instance started with --remote-debugging-port.
export async function connect(port = Number(process.env.FONTMATCH_PORT) || 9334) {
  let target = null
  for (let i = 0; i < 60 && !target; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      target = list.find((t) => t.type === 'page' && /index\.html|localhost:5173|pages\.dev/.test(t.url))
    } catch {
      /* not up yet */
    }
    if (!target) await sleep(500)
  }
  if (!target) throw new Error('DocuEdit page target not found')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => (ws.onopen = resolve))
  let id = 0
  const waiters = new Map()
  const listeners = []
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && waiters.has(msg.id)) {
      waiters.get(msg.id)(msg)
      waiters.delete(msg.id)
    } else if (msg.method) for (const listener of listeners) listener(msg)
  }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      id += 1
      const current = id
      const timer = setTimeout(() => {
        waiters.delete(current)
        console.error(`cdp timeout: ${method}`)
        resolve({})
      }, 8000)
      waiters.set(current, (msg) => {
        clearTimeout(timer)
        resolve(msg)
      })
      ws.send(JSON.stringify({ id: current, method, params }))
    })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluate failed')
    return r.result?.result?.value
  }
  const mouse = (type, x, y, extra = {}) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra })
  const click = async (x, y) => {
    await mouse('mouseMoved', x, y, { button: 'none' })
    await mouse('mousePressed', x, y, { buttons: 1 })
    await mouse('mouseReleased', x, y, { buttons: 0 })
  }
  const drag = async (x1, y1, x2, y2) => {
    await mouse('mouseMoved', x1, y1, { button: 'none' })
    await mouse('mousePressed', x1, y1, { buttons: 1 })
    for (let i = 1; i <= 10; i += 1) {
      await mouse('mouseMoved', x1 + ((x2 - x1) * i) / 10, y1 + ((y2 - y1) * i) / 10, { buttons: 1 })
      await sleep(16)
    }
    await mouse('mouseReleased', x2, y2, { buttons: 0 })
  }
  const key = async (k, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk })
  }
  const screenshot = async (file) => {
    // A busy computer can miss the time limit; the picture can simply be taken again.
    let r = {}
    for (let i = 0; i < 4 && !r.result?.data; i += 1) r = await send('Page.captureScreenshot', { format: 'png' })
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, Buffer.from(r.result.data, 'base64'))
  }
  return { ws, send, evaluate, click, drag, key, mouse, screenshot, on: (fn) => listeners.push(fn) }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
