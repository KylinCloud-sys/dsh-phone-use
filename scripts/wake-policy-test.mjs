// 手机权限三档硬门的伪宿主测试（不需要 DSH 进程）
// 用法： node scripts/wake-policy-test.mjs
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply, getWakePolicy, setWakePolicy } from '../index.js'

const handlers = []
let route

const ctx = {
  on(name, handler) {
    handlers.push({ name, handler })
    return () => {}
  },
  effect(callback) {
    const dispose = callback()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  get(name) {
    if (name === 'webServer') {
      return {
        register(value) {
          route = value
          return () => {}
        },
      }
    }
    return undefined
  },
  logger: { warn() {}, error() {}, info() {} },
  plugin() {
    return Promise.resolve()
  },
}

await apply(ctx)

const pre = handlers.find((item) => item.name === 'tools/pre-execute')
assert.ok(pre, 'tools/pre-execute listener is registered')

function makeExec(name, sessionId = 's1') {
  return { name, agent: { session: { id: sessionId } } }
}

async function run(exec) {
  let nextCalls = 0
  const decision = await pre.handler(exec, async () => {
    nextCalls += 1
    return { kind: 'allow' }
  })
  return { decision, nextCalls }
}

// Default = block: denied without calling downstream.
assert.equal(getWakePolicy('s1'), 'block')
let called = await run(makeExec('mcp__phone__phone_wake'))
assert.equal(called.decision.kind, 'deny')
assert.equal(called.nextCalls, 0)
assert.match(called.decision.reason, /手机权限/)

// once: allow exactly one call, then back to block.
setWakePolicy('s1', 'once')
assert.equal(getWakePolicy('s1'), 'once')
called = await run(makeExec('mcp__phone__phone_wake'))
assert.equal(called.decision.kind, 'allow')
assert.equal(called.nextCalls, 1)
assert.equal(getWakePolicy('s1'), 'block')
called = await run(makeExec('mcp__phone__phone_wake'))
assert.equal(called.decision.kind, 'deny')
assert.equal(called.nextCalls, 0)

// always: stays allowed for repeated calls, until explicitly set back.
setWakePolicy('s1', 'always')
for (let i = 0; i < 3; i += 1) {
  called = await run(makeExec('mcp__phone__phone_wake'))
  assert.equal(called.decision.kind, 'allow')
  assert.equal(called.nextCalls, 1)
}
assert.equal(getWakePolicy('s1'), 'always')
setWakePolicy('s1', 'block')
assert.equal(getWakePolicy('s1'), 'block')

// phone_wheel is not gated even while phone_wake is blocked.
called = await run(makeExec('mcp__phone__phone_wheel'))
assert.equal(called.decision.kind, 'allow')
assert.equal(called.nextCalls, 1)

// Any other tool (e.g. adb) bypasses the phone permission gate too.
called = await run(makeExec('mcp__adb__adb'))
assert.equal(called.decision.kind, 'allow')
assert.equal(called.nextCalls, 1)

// Unknown policy is rejected.
assert.throws(() => setWakePolicy('s1', 'nope'), /invalid wake policy/)

// The HTTP route reads/writes the same host state.
assert.equal(route && route.kind, 'exact')
assert.equal(route && route.path, '/phone-use/wake-policy')
assert.equal(route && route.auth, 'required')

function makeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(value) { this.body = String(value || '') },
  }
}

let res = makeResponse()
await route.handler({ method: 'GET', url: '/phone-use/wake-policy?sessionId=s2' }, res)
assert.equal(res.statusCode, 200)
assert.deepEqual(JSON.parse(res.body), { ok: true, sessionId: 's2', policy: 'block' })

const request = Readable.from([Buffer.from(JSON.stringify({ sessionId: 's2', policy: 'always' }))])
request.method = 'POST'
request.url = '/phone-use/wake-policy'
res = makeResponse()
await route.handler(request, res)
assert.equal(res.statusCode, 200)
assert.equal(JSON.parse(res.body).policy, 'always')
assert.equal(getWakePolicy('s2'), 'always')

console.log('wake-policy-test OK: block / once / always / wheel / route')
