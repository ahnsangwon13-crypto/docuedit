const REPO = 'ahnsangwon13-crypto/docuedit'
const VERSION_RE = /^\d+\.\d+\.\d+$/
const FILE_RE = /^DocuEdit[._-]Setup[._-]\d+\.\d+\.\d+\.exe$/i

export async function onRequest(context) {
  const { request, params } = context
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 })
  }

  const version = String(params.version || '')
  const file = String(params.file || '')
  if (!VERSION_RE.test(version) || !FILE_RE.test(file)) {
    return new Response('Not Found', { status: 404 })
  }

  const upstreamUrl = `https://github.com/${REPO}/releases/download/v${version}/${encodeURIComponent(file)}`
  const reqHeaders = new Headers({ 'User-Agent': 'DocuEdit-Download/1.0' })
  const range = request.headers.get('Range')
  if (range) reqHeaders.set('Range', range)

  const upstream = await fetch(upstreamUrl, {
    method: request.method,
    headers: reqHeaders,
    redirect: 'follow'
  })

  if (!upstream.ok && upstream.status !== 206) {
    return new Response('Not Found', { status: upstream.status === 404 ? 404 : 502 })
  }

  const resHeaders = new Headers()
  resHeaders.set('Content-Type', 'application/octet-stream')
  resHeaders.set('Content-Disposition', `attachment; filename="${file}"`)
  resHeaders.set('Cache-Control', 'public, max-age=31536000, immutable')
  const cl = upstream.headers.get('Content-Length')
  if (cl) resHeaders.set('Content-Length', cl)
  const cr = upstream.headers.get('Content-Range')
  if (cr) resHeaders.set('Content-Range', cr)
  const ar = upstream.headers.get('Accept-Ranges')
  if (ar) resHeaders.set('Accept-Ranges', ar)
  const etag = upstream.headers.get('ETag')
  if (etag) resHeaders.set('ETag', etag)

  return new Response(request.method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: resHeaders
  })
}
