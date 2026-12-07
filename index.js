/**
 * Host half of the file-edit bundle.
 *
 * Exposes exactly one route, `POST /file-edit/write`, which replaces the UTF-8
 * text of one file the Session's own working directory contains.
 *
 * Three fences stand in front of every write, in this order:
 *
 * 1. Connection authentication — `ctx.connection.requestRejection()` applies the
 *    Host/Origin fence and the signed browser cookie, so a foreign page cannot
 *    reach the route even though it can reach the port.
 * 2. Workspace containment — the target must resolve inside the Session's
 *    working directory. The body carries no root; the Host owns it.
 * 3. Sandbox policy — `ctx.sandboxPolicy.resolve({ session })` supplies the
 *    mode and the writable roots, and `ctx.fs.writeText()` enforces them.
 *
 * A stale write is refused rather than silently overwriting: the Client sends
 * the file version it read, and `fs.writeText` compares it before publishing.
 */
/** The only route this bundle serves. */
const WRITE_PATH = '/file-edit/write'

/** Largest text a single save may carry. */
const MAX_BYTES = 8 * 1024 * 1024

/** Services this bundle needs; a profile without any of them stays inert. */
export const inject = ['webServer', 'connection', 'fs', 'sandboxPolicy', 'workingDirectory', 'sessions']

/** Reply with one JSON value. */
function send(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** Read a request body as JSON, refusing anything oversized or malformed. */
async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BYTES + 4096) return null
    chunks.push(chunk)
  }
  if (size === 0) return null
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

/**
 * Pick the live Session that owns one file path.
 *
 * The Client cannot be trusted to name the right Session, and an id it believes
 * in may already be gone. So the hint decides only when it names a live
 * Session; otherwise the Session whose committed working directory is the
 * longest prefix of `path` wins, which is the workspace the file lives in.
 * @param ctx - Host context exposing the session store and the working directory.
 * @param hint - the Client's Session id, if it sent one.
 * @param path - the file path from the request.
 * @returns the owning Session, or `undefined` when none contains the path.
 */
function resolveSession(ctx, hint, path) {
  if (typeof hint === 'string') {
    const named = ctx.sessions.get(hint)
    if (named !== undefined && named !== null) return named
  }
  const segments = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const wanted = segments(path)
  let best
  let bestLength = -1
  for (const session of ctx.sessions.list()) {
    const directory = ctx.workingDirectory.get(session)
    if (typeof directory !== 'string' || directory.length === 0) continue
    const root = segments(directory)
    if (root.length <= bestLength) continue
    if (wanted === root || wanted.startsWith(root + '/')) {
      best = session
      bestLength = root.length
    }
  }
  return best
}

/**
 * @param ctx - Host context carrying the web carrier, Connection, the filesystem,
 *   the sandbox policy and the working-directory owner.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: WRITE_PATH,
    handler: async (req, res) => {
      // Fence 1: is this request from an authenticated peer of this Host?
      const rejection = ctx.connection.requestRejection(req)
      if (rejection !== undefined) {
        res.writeHead(rejection)
        res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
        return
      }

      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }

      const payload = await readJson(req)
      if (payload === null || typeof payload !== 'object') {
        send(res, 400, { ok: false, error: 'malformed body' })
        return
      }

      const { sessionId, path, content, version } = payload
      if (typeof path !== 'string' || typeof content !== 'string') {
        send(res, 400, { ok: false, error: 'path and content are required' })
        return
      }
      if (version !== undefined && typeof version !== 'string') {
        send(res, 400, { ok: false, error: 'version must be a string when present' })
        return
      }

      // Resolve the Session that owns this file. The Client's `sessionId` is a
      // hint, not an authority: it is used when it names a live Session, and
      // otherwise the Host picks the live Session whose working directory
      // contains the path. The directory always comes from the Host.
      const session = resolveSession(ctx, typeof sessionId === 'string' ? sessionId : undefined, path)
      if (session === undefined) {
        // Name what the Host actually saw, so a mismatched id is diagnosable
        // instead of a bare refusal. Session ids only: the directories they
        // point at stay on this side of the wire.
        send(res, 404, {
          ok: false,
          error: 'no live session owns this path',
          seenSession: typeof sessionId === 'string' ? sessionId : null,
          liveSessions: ctx.sessions.list().map(entry => entry.id),
        })
        return
      }

      try {
        // Fence 2: resolve inside the Session's own working directory.
        // `get` reads the committed directory of a Session; `ensure` is for a
        // live Agent and needs its fiber, which a plain HTTP request has none of.
        const root = ctx.workingDirectory.get(session)
        const target = await ctx.fs.resolve(path, { cwd: root })
        const rootTarget = await ctx.fs.resolve(root)
        if (!ctx.fs.contains(rootTarget, target)) {
          send(res, 403, { ok: false, error: 'path is outside the session workspace' })
          return
        }

        // Fence 3: the Session's own sandbox policy fences this exact write.
        const policy = ctx.sandboxPolicy.resolve({ session })

        const expected = typeof version === 'string' ? { kind: 'replaceIfVersion', version } : undefined
        const outcome = await ctx.fs.writeText(target, content, expected, undefined, policy)
        send(res, 200, {
          ok: true,
          operation: outcome.operation,
          version: outcome.version,
        })
      } catch (error) {
        // A stale version and a sandbox refusal are ordinary outcomes, not crashes.
        const code = typeof error === 'object' && error !== null && typeof error.code === 'string'
          ? error.code
          : undefined
        const message = error instanceof Error ? error.message : String(error)
        send(res, code === 'FS_STALE_VERSION' ? 409 : 500, { ok: false, code, error: message })
      }
    },
  }), 'file-edit: write route')
}