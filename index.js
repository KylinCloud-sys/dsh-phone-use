// dsh-phone-use — DSH 插件入口
//
// 本文件做三件事：
//   1. 在宿主 tools/pre-execute 管道上给 phone_wake / phone_wheel 加原生审批硬门
//   2. 注册技能 phone
//   3. 通过 @deepseek-ai/dsh-mcp-client 把 mcp/server.mjs 作为 stdio MCP 服务挂上
// 工具由宿主注入，名字形如 mcp__phone__phone_wake / mcp__phone__phone_wheel，每个会话都有。

import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import { SKILL_CONTENT } from './skill-content.mjs'

export const name = 'phone-use'
export const inject = ['tools']

const SERVER = fileURLToPath(new URL('./mcp/server.mjs', import.meta.url))
const GATED_TOOLS = new Set(['mcp__phone__phone_wake', 'mcp__phone__phone_wheel'])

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
  // 0) 权限硬门：不依赖技能文字、也不依赖任何客户端开关。
  // 所有 phone_wake / phone_wheel 调用都经 DSH 原生 tools/pre-execute -> approval 服务弹窗，
  // 用户不点允许就执行不了（没有可用审批通道时 DSH 会 fail-closed 拒绝）。
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (!GATED_TOOLS.has(exec.name) || decision.kind !== 'allow') return decision
    return {
      kind: 'ask',
      reason: 'phone-use 插件要在后台唤醒或滚动你的手机，需要你本人确认。',
      displayReason: {
        en: 'phone-use wants to wake or scroll your phone in the background. Allow this call?',
        'zh-CN': 'phone-use 插件要在后台唤醒或滚动你的手机，是否允许本次调用？',
      },
    }
  }, { prepend: true })

  // 1) 技能
  const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
  if (skills && typeof skills.register === 'function') {
    try {
      skills.register({
        name: 'phone',
        title: '手机后台操控 · 唤起与滚轮',
        description:
          '手机后台操控的 dsh-cua 补丁：phone_wake 全后台唤起/恢复小米互联，phone_wheel 后台滚轮；其余手机 UI 操作一律通过 dsh-cua 的 cua_run_code 完成。' +
          '硬规则：每次调用 phone_wake / phone_wheel 都由 DSH 原生审批弹窗确认，必须等用户本人同意，不得绕过；收到 unlockRequired 要提醒主人手动指纹解锁并等确认；只用互联不打 adb、全后台不抢焦点、未经许可不发消息不下单、失败即停。',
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
