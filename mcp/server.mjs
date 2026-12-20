#!/usr/bin/env node
// dsh-phone-use — MCP stdio server
//
// 由 @deepseek-ai/dsh-mcp-client 拉起（见 mcp/dsh-plugin.mjs），
// 工具以 mcp__phone__* 的形式出现在每个会话里。
//
// 传输：JSON-RPC 2.0，同时兼容「一行一条 JSON」与「Content-Length 头」两种分帧。

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.resolve(__dirname, '..')
const SCRIPT = path.join(PKG_DIR, 'scripts', 'phone.ps1')
const CONFIG_FILE = path.join(PKG_DIR, 'config.json')
// 固定目录：不依赖任何环境变量，装好就能用。每次 mkdtemp 会让帧缓存位置飘忽，没必要。
const BASE = path.join(os.tmpdir(), 'dsh-phone-use')
const MCP_PROTOCOL_VERSION = '2024-11-05'
const SERVER_NAME = 'phone'

let SERVER_VERSION = '0.2.0'
try {
  SERVER_VERSION = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')).version
} catch {
  /* 忽略 */
}

fs.mkdirSync(BASE, { recursive: true })

/**
 * 固定帧文件：原始帧与展示帧分开。
 * - last.raw.png：无标尺原始整帧，verify / diff / baseline 只用它；
 * - last.png：最近一次给模型看的展示图（全屏或区域，带标尺）；
 * - last.region.png：显式 region 请求的展示图；
 * - baseline.png：modelBaseline（模型最近一次实际收到的整屏图，无标尺）；
 * - view-state.json：关键帧状态（opsSinceFull / baselineMeta / lastFrame）。
 * PowerShell 侧「先读 baseline 做差分、再写 out」，prev/out 不同名也安全。
 */
const FRAME = path.join(BASE, 'last.png')
const FRAME_RAW = path.join(BASE, 'last.raw.png')
const REGION = path.join(BASE, 'last.region.png')
// 会话开始时清掉上一会话的 baseline/view-state（modelBaseline 必须属于当前模型上下文）。
const KEEP = new Set(['last.png', 'last.raw.png', 'last.region.png', 'plugin-boot.log'])

/** 启动时清掉历史遗留（旧版本按时间戳命名的截图等），保留关键帧与基线。 */
function sweep() {
  try {
    for (const name of fs.readdirSync(BASE)) {
      if (KEEP.has(name)) continue
      const p = path.join(BASE, name)
      try {
        const st = fs.statSync(p)
        if (st.isFile()) fs.unlinkSync(p)
      } catch {
        /* 占用中就算了 */
      }
    }
  } catch {
    /* 目录不存在等，忽略 */
  }
}
sweep()

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
  } catch {
    return {}
  }
}

function run(req, timeoutMs = 60000) {
  const cfg = readConfig()
  if (cfg.window) req = { ...req, win: cfg.window }
  if (cfg.invertWheel === true) req = { ...req, invertWheel: true }
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const reqFile = path.join(BASE, `mcp-req-${id}.json`)
  const resFile = path.join(BASE, `mcp-res-${id}.json`)
  fs.writeFileSync(reqFile, JSON.stringify(req), 'utf8')
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', SCRIPT, '-RequestFile', reqFile, '-ResultFile', resFile,
    ], { windowsHide: true })
    let err = ''
    child.stderr.on('data', (d) => { err += String(d) })
    const timer = setTimeout(() => { try { child.kill() } catch {} }, timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, error: `无法启动 PowerShell: ${e.message}` })
    })
    child.on('close', () => {
      clearTimeout(timer)
      let out
      try {
        out = JSON.parse(fs.readFileSync(resFile, 'utf8'))
      } catch {
        out = { ok: false, error: err.trim().split(/\r?\n/).slice(-3).join(' | ') || '执行器无输出' }
      }
      try { fs.unlinkSync(reqFile) } catch {}
      try { fs.unlinkSync(resFile) } catch {}
      resolve(out)
    })
  })
}

// ---------------------------------------------------------------------------
// 工具定义（v0.8：只保留 phone_wake + phone_wheel，其余通用操作交给 dsh-cua）
// ---------------------------------------------------------------------------
const TOOLS = [
  {
    name: 'phone_wake',
    description: '全后台唤起/恢复小米互联并等待真实手机画面（不点任务栏、不发 SendInput、不动鼠标、不抢焦点）。插件按「纯色 → 动态 → OCR」三套判据综合判定：每 2 秒走一套，共 5 套（10 秒）。state 含义：ready/restored/started=已解锁有真实画面；awaiting-unlock=已连上但手机锁屏，必须让主人手动指纹解锁并等确认；connect-failed=连不上（读到「加载失败」，或等满 10 秒仍是「正在连接」）；screen-not-projected=窗口在但画面空白；phone-not-found=设备不在附近或不在同一局域网。插件绝不点击锁屏、授权或配对按钮。',
    inputSchema: {
      type: 'object',
      properties: {
        timeoutMs: { type: 'integer', minimum: 3000, maximum: 60000, description: '等待小米互联/手机画面出现的最长时间，默认 15000ms' },
      },
      additionalProperties: false,
    },
    async handler(args = {}) {
      const timeoutMs = Number.isFinite(Number(args.timeoutMs)) ? Number(args.timeoutMs) : 15000
      const bounded = Math.max(3000, Math.min(60000, Math.trunc(timeoutMs)))
      const r = await run({ action: 'wake', timeoutMs: bounded }, bounded + 25000)
      // 失败：把 state / deviceState / userActionRequired / error 原样透出，
      // 调用方才能区分「设备不在场」「还在连」「连不上」「客户端缺失」。
      if (r.ok === false) {
        return {
          text: {
            ok: false,
            action: 'wake',
            state: r.state,
            deviceState: r.deviceState,
            started: !!r.started,
            restored: !!r.restored,
            unlockRequired: false,
            errorPage: r.errorPage,
            evidence: r.evidence,
            ocrAvailable: r.ocrAvailable,
            ocrHint: r.ocrHint,
            ...(r.ocrAvailable === false ? { ocrMissing: r.ocrHint } : {}),
            error: r.error,
            userActionRequired: r.userActionRequired,
          },
        }
      }
      // 成功：按真实状态透出，不能一律报 unlockRequired=true。
      return {
        text: {
          ok: true,
          action: 'wake',
          state: r.state,
          surface: r.surface,
          s: [r.screen.w, r.screen.h],
          aspect: r.aspect,
          started: !!r.started,
          restored: !!r.restored,
          unlockRequired: r.unlockRequired === true,
          unlockState: r.unlockState,
          evidence: r.evidence,
          ocrAvailable: r.ocrAvailable,
          ocrHint: r.ocrHint,
          ...(r.ocrAvailable === false ? { ocrMissing: r.ocrHint } : {}),
          userPrompt: r.userPrompt,
        },
      }
    },
  },
  {
    name: 'phone_wheel',
    description: '在小米互联手机画面上滚动（后台，不抢焦点）：通过 WM_MOUSEWHEEL 向手机画面透传滚轮，不移动真实鼠标。这是 dsh-cua 没有的能力（dsh-cua 的 scroll 永远走系统指针）；其余操作请用 dsh-cua 的 cua_run_code。',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down'], description: '滚动方向：up 向上，down 向下' },
        notches: { type: 'integer', minimum: 1, maximum: 10, description: '滚轮格数，1-10，默认 3' },
        at: { type: 'string', description: '滚动位置（画面区百分比 "x,y"），默认 "50,50"' },
        wait: { type: 'integer', description: '滚动后等待毫秒数，默认 400' },
      },
      required: ['direction'],
      additionalProperties: false,
    },
    async handler(args = {}) {
      const direction = args.direction === 'up' || args.direction === 'down' ? args.direction : null
      if (!direction) return { text: { ok: false, error: 'direction 只能是 up 或 down' } }
      const notches = Number.isFinite(Number(args.notches)) ? Math.max(1, Math.min(10, Math.trunc(Number(args.notches)))) : 3
      const at = args.at ? String(args.at) : '50,50'
      const wait = Number.isFinite(Number(args.wait)) ? Math.max(0, Math.min(5000, Math.trunc(Number(args.wait)))) : 400
      const r = await run({
        action: 'batch',
        steps: [{ op: 'wheel', wheel: direction, notches, at, wait }],
        capture: false,
      }, 60000)
      if (r.ok === false) {
        if (r.stale) {
          return { text: { ok: false, stale: true, state: 'stale_frame', reason: r.reason, expectedS: r.expectedS, s: r.s } }
        }
        return { text: { ok: false, error: r.error } }
      }
      const payload = {
        ok: true,
        action: 'wheel',
        s: [r.screen.w, r.screen.h],
        did: (r.steps || []).length,
      }
      if (r.scrolled !== undefined) {
        payload.scrolled = r.scrolled
        payload.atEdge = r.atEdge
        payload.notScrollable = r.notScrollable
        if (r.wheel) payload.wheel = r.wheel
      }
      return { text: payload }
    },
  },
]

// ---------------------------------------------------------------------------
// JSON-RPC / MCP
// ---------------------------------------------------------------------------
const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

async function handleCall(id, params) {
  const tool = TOOL_BY_NAME.get(params?.name)
  if (!tool) return rpcError(id, -32602, `Unknown tool: ${params?.name}`)
  let res
  try {
    res = await tool.handler(params.arguments || {})
  } catch (e) {
    return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: e.message }) }] } }
  }
  const content = [{ type: 'text', text: JSON.stringify(res.text) }]
  if (res.image && fs.existsSync(res.image)) {
    try {
      const data = fs.readFileSync(res.image).toString('base64')
      content.push({ type: 'image', data, mimeType: 'image/png' })
    } catch {
      /* 图片读失败就只回文本 */
    }
  }
  return { jsonrpc: '2.0', id, result: { content } }
}

async function dispatch(msg) {
  const { id, method, params } = msg || {}
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'dsh-phone-use', version: SERVER_VERSION },
      },
    }
  }
  if (method === 'notifications/initialized' || method === 'initialized') return null
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) },
    }
  }
  if (method === 'tools/call') return await handleCall(id, params)
  if (method === 'shutdown') { setTimeout(() => process.exit(0), 10); return { jsonrpc: '2.0', id, result: null } }
  return rpcError(id, -32601, `Method not found: ${method}`)
}

let framingMode = 'line'
function send(message) {
  if (!message) return
  const payload = JSON.stringify(message)
  if (framingMode === 'headers') {
    process.stdout.write(`Content-Length: ${Buffer.byteLength(payload, 'utf8')}\r\n\r\n${payload}`)
  } else {
    process.stdout.write(`${payload}\n`)
  }
}

let buffer = Buffer.alloc(0)
function ingest(chunk) {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    if (buffer.length === 0) return
    const asText = buffer.toString('utf8')
    if (asText.startsWith('Content-Length:')) {
      framingMode = 'headers'
      const headerEnd = asText.indexOf('\r\n\r\n')
      if (headerEnd === -1) return
      const match = /Content-Length:\s*(\d+)/i.exec(asText.slice(0, headerEnd))
      if (!match) { buffer = Buffer.alloc(0); return }
      const length = Number(match[1])
      const bodyStart = headerEnd + 4
      if (buffer.length < bodyStart + length) return
      const body = buffer.subarray(bodyStart, bodyStart + length).toString('utf8')
      buffer = buffer.subarray(bodyStart + length)
      void onMessage(body)
      continue
    }
    const newline = asText.indexOf('\n')
    if (newline === -1) return
    const line = asText.slice(0, newline).trim()
    buffer = buffer.subarray(Buffer.byteLength(asText.slice(0, newline + 1), 'utf8'))
    if (line) void onMessage(line)
  }
}

async function onMessage(raw) {
  let msg
  try {
    msg = JSON.parse(raw)
  } catch {
    return
  }
  const reply = await dispatch(msg)
  if (reply) send(reply)
}

process.stdin.on('data', ingest)
process.stdin.on('error', () => {})
process.on('uncaughtException', (e) => {
  process.stderr.write(`dsh-phone-use mcp: ${e?.stack || e}\n`)
})
process.on('unhandledRejection', (e) => {
  process.stderr.write(`dsh-phone-use mcp rejection: ${e?.stack || e}\n`)
})

// --self-test：不连宿主，直接跑一遍工具，便于排查
if (process.argv.includes('--self-test')) {
  const info = await TOOLS[0].handler({})
  process.stdout.write(JSON.stringify({ selfTest: true, info: info.text }) + '\n')
  process.exit(0)
}
