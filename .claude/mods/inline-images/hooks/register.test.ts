import type { On } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'
import { cellsFor, picturesOf, thumbnailSize } from './register'

const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
const done = { tool_use_id: 'id', isRunning: false, isErrored: false }

test('a read image is drawn and a read text file is not', () => {
  expect(picturesOf({ ...done, tool: 'Read', input: { file_path: '/a/b.PNG' } })).toEqual([{ key: 'id-0', path: '/a/b.PNG' }])
  expect(picturesOf({ ...done, tool: 'Read', input: { file_path: '/a/b.py' } })).toEqual([])
})

test('sent files are drawn by their resolved paths', () => {
  const output = { attachments: [{ path: '/a/notes.md' }, { path: '/a/frame.jpg' }] }
  expect(picturesOf({ ...done, tool: 'SendUserFile', input: { files: ['frame.jpg'] }, output })).toEqual([
    { key: 'id-0', path: '/a/frame.jpg' },
  ])
})

test('a running call draws nothing', () => {
  expect(picturesOf({ ...done, isRunning: true, tool: 'Read', input: { file_path: '/a/b.png' } })).toEqual([])
})

test('a C64 frame fills the width, an icon stays small, a tall picture keeps to the rows', () => {
  expect(cellsFor({ width: 320, height: 200 }, 120)).toEqual({ columns: 80, rows: 25 })
  expect(cellsFor({ width: 32, height: 32 }, 120)).toEqual({ columns: 8, rows: 4 })
  expect(cellsFor({ width: 500, height: 1000 }, 120)).toEqual({ columns: 25, rows: 25 })
})

test('a thumbnail fits the engine limit uncompressed and is never enlarged', () => {
  const { width, height } = thumbnailSize({ width: 3840, height: 2160 })
  expect(width * height * 4 < 2 * 1024 * 1024).toBe(true)
  expect(thumbnailSize({ width: 320, height: 200 })).toEqual({ width: 320, height: 200 })
})

const launchedByPress = async ($: Engine, on: On, mouseDownAfterPressMs: number, path = '/a/frame.png') => {
  const launched: string[] = []
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { TMPDIR: '/tmp' })
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: { base64: ONE_PIXEL_PNG } }))
  on('process.run', (_, e) => {
    const [program = ''] = e.argv
    if (program.endsWith('/open') || program.endsWith('/sh')) launched.push(e.argv.slice(0, 3).join(' '))
    const stdout = program.endsWith('/sips') ? 'pixelWidth: 320\npixelHeight: 200' : `${1_000_000 + mouseDownAfterPressMs}`

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  const ui = await $.ui.mount({
    plugin: 'inline-images',
    component: 'ToolUse',
    surface: 'terminal',
    requestId: 'id',
    viewport: { columns: 120, rows: 50, isFullscreen: true },
    props: { ...done, isInterrupted: false, tool: 'SendUserFile', input: {}, output: { attachments: [{ path }] } },
  })
  await ui.press({ key: 'id-0' })
  await clock.advance(1000)
  await ui.unmount()

  return launched
}

test('a press with no second mouse-down opens Quick Look', async ($, on) => {
  expect((await launchedByPress($, on, -80))[0]).toContain('qlmanage -p')
})

test('a press followed by a second mouse-down opens Preview', async ($, on) => {
  expect(await launchedByPress($, on, 120)).toEqual(['/usr/bin/open -a Preview'])
})

test('a double-click on a clip opens QuickTime Player', async ($, on) => {
  expect(await launchedByPress($, on, 120, '/a/clip.mp4')).toEqual(['/usr/bin/open -a QuickTime Player'])
})

test('a click on a clip plays it in ffplay, which qlmanage crashes on', async ($, on) => {
  const [launched] = await launchedByPress($, on, -80, '/a/clip.mp4')
  expect(launched).toContain('ffplay')
  expect(launched).not.toContain('qlmanage')
})

test('a double-click on a clip QuickTime cannot play still uses ffplay', async ($, on) => {
  expect((await launchedByPress($, on, 120, '/a/clip.mkv'))[0]).toContain('ffplay')
})
