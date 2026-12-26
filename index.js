// dsh-phone-use — DSH 插件入口
//
// 本文件做四件事：
//   1. 为每个会话的 phone_wake 维护三档「手机权限」状态（block / once / always）
//   2. 在宿主 tools/pre-execute 管道上按该状态做硬门（禁止=拒；允许一次=放行一次后归零；永久允许=放行）
//   3. 注册技能 phone
//   4. 通过 @deepseek-ai/dsh-mcp-client 把 mcp/server.mjs 作为 stdio MCP 服务挂上
// 工具由宿主注入，名字形如 mcp__phone__phone_wake / mcp__phone__phone_wheel，每个会话都有。

import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import { SKILL_CONTENT } from './skill-content.mjs'

export const name = 'phone-use'
export const inject = ['tools', 'webServer']

const SERVER = fileURLToPath(new URL('./mcp/server.mjs', import.meta.url))
const WAKE_TOOL = 'mcp__phone__phone_wake'
const WAKE_POLICY_PATH = '/phone-use/wake-policy'
const WAKE_POLICY_VALUES = new Set(['block', 'once', 'always'])
const DEFAULT_WAKE_POLICY = 'block'

// 每个会话的「手机权限」。只存在宿主进程里：默认禁止，允许一次用后立即回到禁止。
const wakePolicies = new Map()

export function getWakePolicy(sessionId) {
  return wakePolicies.get(String(sessionId || '')) || DEFAULT_WAKE_POLICY
}

export function setWakePolicy(sessionId, policy) {
  if (!WAKE_POLICY_VALUES.has(policy)) throw new Error('invalid wake policy: ' + String(policy))
  const key = String(sessionId || '')
  if (policy === DEFAULT_WAKE_POLICY) wakePolicies.delete(key)
  else wakePolicies.set(key, policy)
  return policy
}

function wakeSessionId(exec) {
  return String(exec?.agent?.session?.id ?? exec?.agent?.id ?? '')
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readJsonBody(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += String(chunk)
    if (raw.length > 4096) throw new Error('body too large')
  }
  return JSON.parse(raw)
}

function installWakePolicyRoute(ctx) {
  const webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
  if (!webServer || typeof webServer.register !== 'function') return

  const handler = async (req, res) => {
    try {
      const requestUrl = new URL(req.url || WAKE_POLICY_PATH, 'http://localhost')

      if (req.method === 'GET') {
        const sessionId = requestUrl.searchParams.get('sessionId') || ''
        sendJson(res, 200, { ok: true, sessionId, policy: getWakePolicy(sessionId) })
        return
      }

      if (req.method === 'POST') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          sendJson(res, 400, { ok: false, error: 'invalid JSON body' })
          return
        }
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
        const policy = body?.policy
        if (!sessionId || !WAKE_POLICY_VALUES.has(policy)) {
          sendJson(res, 400, { ok: false, error: 'sessionId and policy (block|once|always) are required' })
          return
        }
        setWakePolicy(sessionId, policy)
        sendJson(res, 200, { ok: true, sessionId, policy: getWakePolicy(sessionId) })
        return
      }

      res.setHeader('Allow', 'GET, POST')
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) })
    }
  }

  try {
    const register = () => webServer.register({
      kind: 'exact',
      path: WAKE_POLICY_PATH,
      auth: 'required',
      handler,
    })
    if (typeof ctx.effect === 'function') ctx.effect(register)
    else register()
  } catch (error) {
    ctx.logger?.warn?.('dsh-phone-use: 手机权限路由注册失败：%s', error?.message || error)
  }
}

export function bridgeConfig() {
  // 临时目录由 mcp/server.mjs 自己按 os.tmpdir() 拼，不需要外部配置。
  return {
    serverName: 'phone',
    transport: 'stdio',
    command: process.execPath,
    args: [SERVER],
    env: {
      ELECTRON_RUN_AS_NODE: '1',
    },
    toolCallTimeoutMs: 120000,
    failOnStartupError: false,
  }
}

export async function apply(ctx) {
  // 0) 手机权限：宿主 tools/pre-execute 硬门，不依赖技能文字、不依赖客户端自觉。
  //    block  -> 直接拒绝，phone_wake 永远调用不到
  //    once   -> 放行这一次，放行后立刻回到 block
  //    always -> 本会话一直放行
  //    phone_wheel 没有开关：连上手机就说明手机权限已经通过了。
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== WAKE_TOOL) return next()
    const sessionId = wakeSessionId(exec)
    const policy = getWakePolicy(sessionId)
    if (policy === 'block') {
      return {
        kind: 'deny',
        reason: '手机权限为「禁止」：请先在输入框下方「手机权限」里选择「允许一次」或「永久允许」。',
      }
    }
    const decision = await next()
    if (decision.kind !== 'allow') return decision
    if (policy === 'once') setWakePolicy(sessionId, 'block')
    return decision
  }, { prepend: true })

  installWakePolicyRoute(ctx)

  // 1) 技能
  const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
  if (skills && typeof skills.register === 'function') {
    try {
      skills.register({
        name: 'phone',
        title: '手机后台操控 · 唤起与滚轮',
        description:
          '手机后台操控的 dsh-cua 补丁：phone_wake 全后台唤起/恢复小米互联，phone_wheel 后台滚轮；其余手机 UI 操作一律通过 dsh-cua 的 cua_run_code 完成。' +
          '硬规则：phone_wake 受输入框下方「手机权限」三档硬开关（禁止/允许一次/永久允许）约束，只有宿主开关放行才能调用，不得绕过；phone_wheel 不需要开关；收到 unlockRequired 要提醒主人手动指纹解锁并等确认；该开关只约束 phone_wake，不限制 adb 等其它手机操作方式；全后台不抢焦点、未经许可不发消息不下单、失败即停。',
        whenToUse:
          '用户要求操作手机（打开某个 App、点某个按钮、发消息、截图看手机屏幕、在手机上输入文字）时使用；' +
          '先读本技能，按手册用 cua_run_code 的 cua 看屏和操作，只在需要唤醒/滚轮时调用 phone_wake / phone_wheel。',
        source: 'dsh-phone-use',
        content: SKILL_CONTENT,
      })
    } catch (error) {
      ctx.logger?.warn?.('dsh-phone-use: 技能注册失败：%s', error?.message || error)
    }
  }

  // 2) MCP 桥接
  let bridge
  try {
    bridge = await import('@deepseek-ai/dsh-mcp-client')
  } catch (error) {
    ctx.logger?.error?.(
      'dsh-phone-use: 缺少 @deepseek-ai/dsh-mcp-client，手机工具不可用：%s',
      error?.message || error,
    )
    return
  }
  const config = bridgeConfig()
  ctx.logger?.info?.('dsh-phone-use: 挂载 MCP server（serverName=%s）', config.serverName)
  const connection = ctx.plugin(bridge, config)
  await connection
}
