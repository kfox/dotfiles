import type { EngineInterface, Register } from 'claude-code'

type Call = { tool_use_id?: string; tool: string; input: unknown; output?: unknown; isRunning: boolean; isErrored: boolean }
type Picture = { key: string; path: string }
type Size = { width: number; height: number }
type Thumbnail = Size & { png: string }

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic)$/i
const VIDEO_FILE = /\.(mp4|mov|m4v|mkv|webm|avi)$/i
const QUICKTIME_FILE = /\.(mp4|mov|m4v)$/i
const FFMPEG = '/opt/homebrew/bin/ffmpeg'
const FRAMES_TO_PICK_POSTER_FROM = 50
const DOUBLE_CLICK_MS = 350
const LAST_MOUSE_DOWN = `
  ObjC.import('CoreGraphics')
  const combinedSession = 0, leftMouseDown = 1
  Date.now() - 1000 * $.CGEventSourceSecondsSinceLastEventType(combinedSession, leftMouseDown)`
// Without the focus, the Esc meant to close the viewer interrupts Claude instead.
const FOCUS_PROCESS = `
  ObjC.import('AppKit')
  function run([pid]) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(pid))
      if (!app.isNil()) {
        if (app.active) return
        app.activateWithOptions($.NSApplicationActivateAllWindows)
      }
      delay(0.1)
    }
  }`
const focused = (viewer: string) =>
  `{ ${viewer} "$1" & /usr/bin/osascript -l JavaScript -e "$2" $!; } </dev/null >/dev/null 2>&1 &`
const QUICK_LOOK = focused('/usr/bin/qlmanage -p')
// macOS 27's qlmanage crashes on mp4 and mov, and hangs on mkv, webm and avi.
const FFPLAY = focused('/opt/homebrew/bin/ffplay -y 640')
const MAX_REMEMBERED = 30
const MAX_COLUMNS = 80
const MAX_ROWS = 25
const CELL_HEIGHT_TO_WIDTH = 2
const SMALLEST_PIXELS_PER_COLUMN = 4
// The engine refuses a tree whose Images decode to more than this in all.
const MAX_TREE_BYTES = 2 * 1024 * 1024
const BYTES_PER_PIXEL = 4
const MAX_THUMBNAIL_PIXELS = (MAX_TREE_BYTES * 0.95) / BYTES_PER_PIXEL

const isVideo = (path: string) => VIDEO_FILE.test(path)

const doubleClickApp = (path: string) => {
  if (!isVideo(path)) return 'Preview'

  return QUICKTIME_FILE.test(path) ? 'QuickTime Player' : undefined
}

const clicksFor = (path: string) => {
  const app = doubleClickApp(path)

  return `${isVideo(path) ? '▶ click: play' : 'click: Quick Look'}${app ? ` · double-click: ${app}` : ''}`
}

export const picturesOf = (call: Call): Picture[] => {
  if (call.isRunning || call.isErrored) return []

  return pathsOf(call)
    .filter(path => IMAGE_FILE.test(path) || isVideo(path))
    .map((path, index) => ({ key: `${call.tool_use_id}-${index}`, path }))
}

const pathsOf = ({ tool, input, output }: Call): string[] => {
  if (tool === 'Read') return [(input as { file_path: string }).file_path]
  if (tool !== 'SendUserFile') return []

  return ((output as { attachments?: { path: string }[] })?.attachments ?? []).map(file => file.path)
}

export const cellsFor = ({ width, height }: Size, available: number) => {
  const rowsPerColumn = height / width / CELL_HEIGHT_TO_WIDTH
  const columns = Math.min(MAX_COLUMNS, available, width / SMALLEST_PIXELS_PER_COLUMN, MAX_ROWS / rowsPerColumn)

  return { columns: Math.max(1, Math.round(columns)), rows: Math.max(1, Math.round(columns * rowsPerColumn)) }
}

export const thumbnailSize = ({ width, height }: Size): Size => {
  const scale = Math.min(1, Math.sqrt(MAX_THUMBNAIL_PIXELS / (width * height)))

  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) }
}

const decodedBytes = (base64: string) => (base64.length * 3) / 4

const measure = async ($: EngineInterface, path: string): Promise<Size | undefined> => {
  const { stdout } = await $.process.run(['/usr/bin/sips', '-g', 'pixelWidth', '-g', 'pixelHeight', path])
  const width = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1])
  const height = Number(/pixelHeight: (\d+)/.exec(stdout)?.[1])

  return width && height ? { width, height } : undefined
}

const extractPoster = ($: EngineInterface, video: string, poster: string) =>
  $.process.run([FFMPEG, '-v', 'error', '-i', video, '-vf', `thumbnail=${FRAMES_TO_PICK_POSTER_FROM},scale=iw*sar:ih`, '-frames:v', '1', poster])

const makeThumbnail = async ($: EngineInterface, { key, path }: Picture): Promise<Thumbnail | undefined> => {
  const folder = `${(await $.env.get('TMPDIR')) ?? '/tmp'}/claude-inline-images`
  const file = `${folder}/${key}.png`

  // Kept per call, so an old row still shows its own picture after the path is overwritten.
  if (!(await $.fs.exists(file))) {
    await $.process.run(['/bin/mkdir', '-p', '-m', '700', folder])
    const unfinished = `${folder}/${crypto.randomUUID()}.png`
    if (isVideo(path)) await extractPoster($, path, unfinished)
    const source = isVideo(path) ? unfinished : path
    const original = await measure($, source)
    if (!original) return undefined
    const { width, height } = thumbnailSize(original)
    await $.process.run(['/usr/bin/sips', '-s', 'format', 'png', '-z', `${height}`, `${width}`, source, '--out', unfinished])
    await $.process.run(['/bin/mv', unfinished, file])
  }

  const size = await measure($, file)
  if (!size) return undefined

  return { ...size, png: (await $.fs.read(file, { as: 'bytes' })).base64 }
}

const thumbnails = new Map<string, Thumbnail>()

// Holds finished thumbnails, not promises: a redraw aborts the one before it, and
// sharing the aborted promise would leave the picture out for good.
const thumbnailOf = async ($: EngineInterface, picture: Picture) => {
  const remembered = thumbnails.get(picture.key)
  if (remembered) return remembered

  const thumbnail = await makeThumbnail($, picture).catch(() => undefined)
  if (!thumbnail) return undefined

  thumbnails.set(picture.key, thumbnail)
  const [oldest] = thumbnails.keys()
  if (thumbnails.size > MAX_REMEMBERED && oldest) thumbnails.delete(oldest)

  return thumbnail
}

const lastMouseDownAt = async ($: EngineInterface) => {
  const { stdout } = await $.process.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', LAST_MOUSE_DOWN])

  return Number(stdout)
}

const openPicture = async ($: EngineInterface, path: string, pressedAt: number) => {
  if (!(await $.fs.exists(path))) {
    $.ui.toast(`${path} is gone`)
    return
  }

  const app = doubleClickApp(path)
  const isDoubleClick = (await lastMouseDownAt($)) > pressedAt
  if (app && isDoubleClick) await $.process.run(['/usr/bin/open', '-a', app, path])
  else await $.process.run(['/bin/sh', '-c', isVideo(path) ? FFPLAY : QUICK_LOOK, 'sh', path, FOCUS_PROCESS])
}

// A double-click raises one press: the terminal UI keeps the second click for
// selecting a word. Only macOS knows that the button went down again.
const click = async ($: EngineInterface, { path }: Picture) => {
  const pressedAt = await $.clock.now()
  $.clock.after(DOUBLE_CLICK_MS, () => openPicture($, path, pressedAt))
}

export const register: Register = on => {
  on('ui.render', { component: ['ToolUse', 'ToolGroup'], surface: 'terminal' }, async ($, e, next) => {
    const row = await next(e)
    if (!e.viewport?.isFullscreen) return row
    if (e.component === 'ToolGroup' && e.props.isExpanded) return row

    const calls: readonly Call[] = e.component === 'ToolGroup' ? e.props.calls : [e.props]
    const pictures = calls.flatMap(picturesOf)
    if (pictures.length === 0) return row

    const { Box, Button, Image, Text } = $.ui.resolve(e)
    const available = e.viewport.columns - 6
    let bytesLeft = MAX_TREE_BYTES
    const drawings = []

    for (const picture of pictures.reverse()) {
      const thumbnail = await thumbnailOf($, picture)
      if (!thumbnail) continue
      const name = picture.path.split('/').pop() ?? picture.path
      const fits = decodedBytes(thumbnail.png) <= bytesLeft
      if (fits) bytesLeft -= decodedBytes(thumbnail.png)

      drawings.unshift(
        <Button key={picture.key} label={name} plain onPress={() => click($, picture)}>
          <Box flexDirection="column">
            {fits && <Image source={{ png: thumbnail.png }} {...cellsFor(thumbnail, available)} alt={name} />}
            <Text dimColor>{name} · {clicksFor(picture.path)}</Text>
          </Box>
        </Button>,
      )
    }

    return (
      <Box flexDirection="column">
        {row}
        <Box flexDirection="column" marginLeft={2}>
          {drawings}
        </Box>
      </Box>
    )
  })
}
