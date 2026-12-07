/**
 * Browser half of the file-edit bundle.
 *
 * Adds one **Edit** control to the preview header
 * (`sidebar.right.tab.document.actions`, whose owner supplies the file's
 * absolute path). While editing, the bundle overlays a textarea across the
 * preview; Save posts the text to the Host's `/file-edit/write` route.
 *
 * The shipped renderers stay untouched: the overlay is this bundle's own DOM
 * inside a fixed layer, and closing it returns the preview exactly as it was.
 */
window.__ModuleLoader__.load({
  id: 'dsh-file-edit',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const createPortal = ReactDOM.createPortal

    /** The Host route this bundle writes through. */
    const WRITE_PATH = '/file-edit/write'

    /** The preview resolves an absolute path only for a file it can read. */
    function hasPath(path) {
      return typeof path === 'string' && path.length > 0
    }

    const styles = `
.fe-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; font: inherit; font-size: 12px; line-height: 1; padding: 4px 9px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); cursor: pointer; }
.fe-btn:hover { background: var(--dsw-alias-bg-layer-2); }
.fe-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.fe-btn[disabled] { opacity: 0.5; cursor: default; }
.fe-btn--icon { padding: 4px; }
.fe-btn--primary { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.fe-note { font-size: 12px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.fe-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); white-space: nowrap; max-width: 40ch; overflow: hidden; text-overflow: ellipsis; }
.fe-layer { position: fixed; z-index: 9000; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); border-left: 1px solid var(--dsw-alias-border-l1); box-shadow: var(--dsw-elevation-prominent); pointer-events: auto; }
.fe-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); flex: none; }
.fe-path { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left; }
.fe-spacer { flex: 1 1 auto; }
.fe-area { flex: 1 1 auto; min-height: 0; width: 100%; box-sizing: border-box; resize: none; border: 0; outline: none; padding: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-primary); background: transparent; tab-size: 2; }
`

    /** A small pencil glyph, matching the copy this control writes through. */
    function PencilIcon() {
      return h('svg', {
        viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true', focusable: 'false',
        style: { display: 'block', flex: 'none' },
      },
        h('path', {
          d: 'M12.1 1.6a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L5.6 12.7l-3 .8.8-3 8.7-8.9Z',
          fill: 'none', stroke: 'currentColor', strokeWidth: '1.3',
          strokeLinejoin: 'round', strokeLinecap: 'round',
        }),
        h('path', { d: 'M10.6 3.1 12.9 5.4', fill: 'none', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round' }),
      )
    }

    /**
     * One editing session, published to both halves of the control.
     *
     * The header button and the overlay are separate slot entries with no
     * shared owner, so the active session lives in this module.
     */
    const sessions = (() => {
      const listeners = new Set()
      let current
      const publish = () => { for (const fn of listeners) fn(current) }
      return {
        subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
        get() { return current },
        open(path, sessionId) { current = { path, sessionId }; publish() },
        close() { if (current !== undefined) { current = undefined; publish() } },
      }
    })()

    /** Subscribe a component to the active editing session. */
    function useSession() {
      const [value, setValue] = React.useState(sessions.get())
      React.useEffect(() => sessions.subscribe(setValue), [])
      return value
    }

    /**
     * Read a whole file's text and version through the Client Remote.
     *
     * The endpoint pages by 1-based line numbers and caps each page at its own
     * `maxLines`, so this walks the file page by page until a page reports EOF.
     * @param remote - Client Remote carrying the `workspaceFiles` namespace.
     * @param sessionId - Session whose workspace resolves the path.
     * @param path - absolute or workspace-relative file path.
     * @param signal - cancels the walk between pages.
     * @returns the joined text and the file version the read observed.
     */
    async function loadFile(remote, sessionId, path, signal) {
      const pages = []
      let offset = 1
      for (;;) {
        if (signal.aborted) throw new Error('cancelled')
        const result = await remote.workspaceFiles.read(sessionId, path, { offset }, signal)
        if (result === null || typeof result !== 'object') throw new Error('the Host returned no page')
        if (result.ok !== true) {
          const failure = result.error
          const message = failure !== null && typeof failure === 'object' && typeof failure.message === 'string'
            ? failure.message
            : 'the file could not be read'
          throw new Error(message)
        }
        const page = result.value
        pages.push(page)
        if (page.eof !== false) return { text: pages.map(entry => entry.text).join('\n'), version: page.version }
        // An empty page would repeat the same offset forever.
        if (page.lines < 1) throw new Error('the file could not be read to its end')
        offset += page.lines
      }
    }

    /**
     * Persist text through this bundle's Host route.
     * @param sessionId - hint; the Host re-resolves the owner if it is stale.
     * @param path - the file to replace.
     * @param content - the complete new text.
     * @param version - the version read before editing, so a concurrent change is refused.
     * @returns the version the write produced.
     */
    async function saveFile(sessionId, path, content, version) {
      const response = await fetch(WRITE_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, path, content, version }),
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error(`save failed (HTTP ${response.status})`)
      }
      if (payload === null || typeof payload !== 'object' || payload.ok !== true) {
        if (payload !== null && typeof payload === 'object' && payload.code === 'FS_STALE_VERSION') {
          throw new Error('the file changed on disk — reopen to see the current text')
        }
        const reason = payload !== null && typeof payload === 'object' && typeof payload.error === 'string'
          ? payload.error
          : `save failed (HTTP ${response.status})`
        throw new Error(reason)
      }
      return typeof payload.version === 'string' ? payload.version : undefined
    }

    /**
     * The editing overlay: mounted only while a session is open.
     * @param props - the Client context, for the Remote face and preview reload.
     */
    function EditorOverlay(props) {
      const ctx = props.ctx
      const session = useSession()

      // The textarea is uncontrolled: writing `value` back on every keystroke
      // would make the browser treat each edit as programmatic. Its undo stack
      // is this plugin's own (see `undo`/`redo` below) so it can never reach
      // the chat composer's history, which the document-level stack shares.
      const [source, setSource] = React.useState('')
      const [loaded, setLoaded] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [error, setError] = React.useState('')
      const [dirty, setDirty] = React.useState(false)

      const area = React.useRef(null)
      const layer = React.useRef(null)
      const version = React.useRef(undefined)
      const opened = React.useRef(undefined)
      const saveRef = React.useRef(() => {})
      const closeRef = React.useRef(() => {})
      const history = React.useRef({ past: [], future: [], lastAt: 0 })
      // The text as it was loaded, for the dirtiness comparison. A ref keeps the
      // key handler reading the current value rather than a stale closure.
      const loadedText = React.useRef('')

      /** The current text: the textarea's own value once it exists. */
      const currentText = () => (area.current === null ? source : area.current.value)

      // Follow the right column's geometry. The position is written straight to
      // the layer's style instead of through state: a state update would paint
      // one frame late and trail the separator during a drag. One rect read per
      // frame while the editor is open costs a few microseconds.
      React.useEffect(() => {
        if (session === undefined) return
        let frame = 0
        let target
        let last = ''
        const measure = () => {
          if (target === undefined || target === null || !target.isConnected) {
            target = document.querySelector('[data-textpreview-content]')
              ?? document.querySelector('[data-sidebar-right-panel]')
              ?? document.querySelector('[data-rightbar-col]')
          }
          const node = layer.current
          if (target !== null && target !== undefined && node !== null) {
            const rect = target.getBoundingClientRect()
            if (rect.width >= 1 && rect.height >= 1) {
              const next = `${rect.left}|${rect.top}|${rect.width}|${rect.height}`
              if (next !== last) {
                last = next
                node.style.left = rect.left + 'px'
                node.style.top = rect.top + 'px'
                node.style.width = rect.width + 'px'
                node.style.height = rect.height + 'px'
              }
            }
          }
          frame = window.requestAnimationFrame(measure)
        }
        frame = window.requestAnimationFrame(measure)
        return () => window.cancelAnimationFrame(frame)
      }, [session && session.path])

      // Load once per opened path.
      React.useEffect(() => {
        if (session === undefined) return
        if (opened.current === session.path) return
        opened.current = session.path
        setLoaded(false)
        setNote('')
        setError('')
        setDirty(false)
        setSource('')
        loadedText.current = ''
        // A different file starts a different history; undoing into the previous
        // file's text would be a silent data change.
        history.current = { past: [], future: [], lastAt: 0 }
        const abort = new AbortController()
        loadFile(ctx.remote, session.sessionId, session.path, abort.signal)
          .then((file) => {
            if (abort.signal.aborted) return
            version.current = file.version
            loadedText.current = file.text
            setSource(file.text)
            setLoaded(true)
          })
          .catch((cause) => {
            if (abort.signal.aborted) return
            setError(cause instanceof Error ? cause.message : String(cause))
          })
        return () => abort.abort()
      }, [session && session.path])

      // Focus once the textarea exists. The text itself arrives through
      // `defaultValue`, so nothing here writes it back into the DOM.
      React.useEffect(() => {
        if (loaded && area.current !== null) area.current.focus()
      }, [loaded])

      /**
       * This editor's own undo history.
       *
       * Chromium resolves undo against a document-level stack that the chat
       * composer also uses, so a `Ctrl+Z` here could reach text typed there. Owning
       * the history keeps every undo local to the file being edited.
       */
      const pushHistory = () => {
        const node = area.current
        if (node === null) return
        const now = Date.now()
        const stack = history.current
        // A run of typing is one step: a pause or a caret jump opens a new one,
        // so a stray Ctrl+Z does not peel back single characters.
        const merged = now - stack.lastAt < 500 && node.selectionStart === node.selectionEnd
        stack.lastAt = now
        if (merged) return
        stack.past.push({ text: node.value, start: node.selectionStart, end: node.selectionEnd })
        if (stack.past.length > 200) stack.past.shift()
        stack.future.length = 0
      }

      const restore = (snapshot) => {
        const node = area.current
        if (node === null || snapshot === undefined) return
        node.value = snapshot.text
        node.setSelectionRange(snapshot.start, snapshot.end)
        setDirty(snapshot.text !== loadedText.current)
        setNote('')
      }

      const undo = () => {
        const stack = history.current
        const previous = stack.past.pop()
        if (previous === undefined) return
        const node = area.current
        if (node !== null) {
          stack.future.push({ text: node.value, start: node.selectionStart, end: node.selectionEnd })
        }
        restore(previous)
      }

      const redo = () => {
        const stack = history.current
        const next = stack.future.pop()
        if (next === undefined) return
        const node = area.current
        if (node !== null) {
          stack.past.push({ text: node.value, start: node.selectionStart, end: node.selectionEnd })
        }
        restore(next)
      }

      // Keep the latest save reachable from the key listener below.
      saveRef.current = () => {
        if (busy || !loaded || session === undefined) return
        const path = session.path
        const sessionId = session.sessionId
        const text = currentText()
        setBusy(true)
        setNote('')
        setError('')
        saveFile(sessionId, path, text, version.current)
          .then((next) => {
            version.current = next
            loadedText.current = text
            setDirty(false)
            setNote('saved')
            // Ask the shipped preview to re-read the file, so closing the editor
            // shows what was just written rather than the stale text.
            props.reloadPreview?.()
          })
          .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))
          .finally(() => setBusy(false))
      }

      // Escape closes; Ctrl/Cmd+S saves. Bound once, reading the live ref.
      React.useEffect(() => {
        // Close asks before dropping unsaved text, and focus returns to the page.
        const close = () => {
          const node = area.current
          if (node !== null && node.value !== loadedText.current) {
            const leave = window.confirm('Discard unsaved changes?')
            if (!leave) return
          }
          sessions.close()
        }
        closeRef.current = close

        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            closeRef.current()
            return
          }
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            saveRef.current()
            return
          }
          // Undo and redo belong to this editor while its textarea has focus.
          // Handling them here stops the document-level stack — shared with the
          // chat composer — from ever seeing the keystroke.
          if (!(event.ctrlKey || event.metaKey) || area.current === null) return
          if (document.activeElement !== area.current) return
          const key = event.key.toLowerCase()
          if (key === 'z') {
            event.preventDefault()
            if (event.shiftKey) redo()
            else undo()
          } else if (key === 'y') {
            event.preventDefault()
            redo()
          }
        }
        // Capture phase: the key is claimed before any bubble listener, so the
        // browser's own undo never starts.
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [])

      if (session === undefined) return null

      // The overlay belongs to the page, not to the sidebar cell that hosts this
      // entry: the docked pane carries a `transform`, which would make a
      // `position: fixed` descendant resolve against that pane instead of the
      // viewport. Portaling to `document.body` restores viewport coordinates.
      const panel = h('div', {
        ref: layer,
        className: 'fe-layer',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Editing ' + session.path,
        // The position is written by the frame loop above; this is only the
        // first paint before that loop has run once.
        style: { left: '0px', top: '0px', width: '0px', height: '0px' },
      },
        h('div', { className: 'fe-head' },
          h('span', { className: 'fe-path', title: session.path }, session.path),
          h('span', { className: 'fe-spacer' }),
          error !== '' && h('span', { className: 'fe-error', title: error }, error),
          error === '' && dirty && h('span', { className: 'fe-note' }, 'unsaved'),
          error === '' && !dirty && note !== '' && h('span', { className: 'fe-note' }, note),
          h('button', {
            type: 'button',
            className: 'fe-btn',
            onClick: () => { closeRef.current() },
          }, 'Close'),
          h('button', {
            type: 'button',
            className: 'fe-btn fe-btn--primary',
            disabled: busy || !loaded,
            onClick: () => { saveRef.current() },
          }, busy ? 'Saving…' : 'Save'),
        ),
        loaded
          ? h('textarea', {
            ref: area,
            className: 'fe-area',
            spellCheck: false,
            'aria-label': 'File contents',
            defaultValue: source,
            // Record the pre-edit text before the browser mutates it, then let
            // the value alone carry the change: nothing writes it back.
            onBeforeInput: () => { pushHistory() },
            onChange: (event) => {
              setNote('')
              setDirty(event.target.value !== loadedText.current)
            },
          })
          : h('div', { className: 'fe-area', style: { color: 'var(--dsw-alias-label-secondary)' } },
            error !== '' ? '' : 'Loading…'),
      )

      return createPortal(panel, document.body)
    }

    /**
     * The header control.
     * @param props - slot props carrying the previewed file's absolute path and session.
     */
    function EditControl(props) {
      const path = props.absolutePath
      const sessionId = props.sessionId
      const active = useSession()
      const ready = hasPath(path)
      const editing = active !== undefined && active.path === path

      return h('button', {
        type: 'button',
        className: 'fe-btn fe-btn--icon',
        disabled: !ready || editing,
        title: editing ? 'Already editing' : 'Edit this file',
        'aria-label': 'Edit file',
        onClick: () => {
          if (!ready || editing) return
          sessions.open(path, sessionId)
        },
      }, h(PencilIcon))
    }

    return {
      inject: ['slots', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        if (typeof document !== 'undefined') {
          ctx.effect(() => {
            const el = document.createElement('style')
            el.textContent = styles
            el.setAttribute('data-dsh-plugin', 'dsh-file-edit')
            document.head.appendChild(el)
            return () => { el.remove() }
          }, 'file-edit: styles')
        }

        ctx.slots.inject('sidebar.right.tab.document.actions', () => ctx.slots.register({
          name: 'sidebar.right.tab.document.actions',
          id: 'file-edit',
          order: 10,
        }, EditControl))

        // The overlay rides the chat flow's own slot list: an ambient entry that
        // renders nothing until a session opens. `reloadPreview` re-reads the
        // file through the preview's own owner after a successful save.
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'file-edit-overlay',
          order: 999,
        }, () => h(EditorOverlay, {
          ctx,
          reloadPreview: () => {
            // The shipped preview owns its reload control; clicking it re-reads
            // the file through the preview's own owner, so the text on screen
            // matches what was just written.
            const button = document.querySelector('[data-textpreview-tool="reload"]')
            if (button instanceof HTMLElement) button.click()
          },
        })))

        // Dropping the plugin removes any open session with it.
        ctx.effect(() => () => sessions.close(), 'file-edit: teardown')
      },
    }
  },
})