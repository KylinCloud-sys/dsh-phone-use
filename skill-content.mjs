// 技能正文（index.js 注册）
export const SKILL_CONTENT = `# 手机操控（dsh-phone-use · dsh-cua 补丁）

> 本技能只补 dsh-cua 没有的两件事：\`phone_wake\`（后台唤醒小米互联）和 \`phone_wheel\`（后台滚轮）。
> **除这两件事以外，所有手机界面操作都用 dsh-cua 的 \`cua_run_code\` + \`cua\` 对象完成。**
>
> 本技能不替代 \`computer-use\` 技能：做任何 cua 调用（包括 \`getCapabilities()\`）前，必须先完整阅读并遵守 \`computer-use\` 技能。

## 硬规则（优先级最高，任何时候不得违反）

1. **先读 computer-use 技能**：任何 \`cua_run_code\` / cua 对象调用（包括能力查询、读屏、截图）前，必须先完整阅读并遵循 \`computer-use\` 技能的全部规则。
2. **手机权限不能绕**：\`phone_wake\` 受宿主「手机权限」三档硬开关约束——「禁止」直接拒绝，「允许一次」放行一次后自动回「禁止」，「永久允许」本会话一直放行；默认「禁止」。这个开关在输入框下方的「手机权限」里改，是宿主的 tools/pre-execute 硬门，不得绕过、不得改用别的入口或脚本直接调 phone.ps1。这个开关只约束 phone_wake，不约束 adb 等其它手机操作方式。\`phone_wheel\` 没有开关，连上手机即可用。\`cua.getApp(...)\` 第一次选应用还会弹 dsh-cua 自己的应用授权卡（独立于手机权限），按提示让用户选择。
3. **唤醒只走 phone_wake**。整条手机操作流程从 \`phone_wake\` 开始。它全后台唤起/恢复小米互联并等待真实画面；成功、失败都先读返回的 \`state\` / \`unlockRequired\` / \`userPrompt\`。**只要 \`unlockRequired=true\`，必须提醒主人在手机上手动指纹解锁，并等主人确认「已解锁」后才能继续；绝不代点锁屏、授权或配对。**
4. **除 phone_wake / phone_wheel 外，手机界面操作走 dsh-cua**：截图、看屏、点击、拖动、输入、按键都通过 \`cua_run_code\` 里的全局 \`cua\` 对象（\`cua.listApps()\`、\`cua.getApp(...)\`、\`app.getWindows()\`、\`window.getScreenshot()\`、\`window.click(...)\` 等）。不要自己用 PowerShell 或脚本操作手机。
5. **全后台**：默认用窗口级后台操作；不要 \`app.activate()\`、不要 \`useSystemInput:true\`、不抢焦点、不移动真实鼠标。必须用前台或系统输入时，先说明并得到用户明确同意，并遵守 computer-use 技能。
6. **未获用户明确许可，绝不自作主张**：下单/支付/确认购买、发消息、删除、卸载、改系统设置、退出登录、授权类弹窗——只报告在哪、等用户确认。拿不准有没有副作用，先问。
7. **可能冲突的操作，先说明并得到同意**：把窗口提到前台、用系统输入（\`useSystemInput:true\`）、任何会占用剪贴板的操作等。
8. **失败即停**：连续两次「该有变化却没变化」就停下来报告，说清已做/未做/卡在哪；不许自动转前台、不许盲目重试。
9. 手机权限三档开关只约束 phone_wake，不约束 adb 等其它手机操作方式；当前内置的小米互联通道不需要 root，手机端不装东西。

## 先找到手机窗口

用 dsh-cua 的发现接口找小米互联窗口：

\`\`\`ts
const apps = await cua.listApps()
inspect(apps.filter(a => /小米|妙享|MiSmart|Xiaomi/i.test(a.displayName ?? '')))
\`\`\`

\`cua.listApps()\` 返回 \`CuaAppInfo\`：\`id\` / \`displayName\` / \`isRunning\`（Windows）。\`cua.findApps('小米')\` 也能搜索（空串或 null 列全部）。用返回的 \`id\` 原样传给 \`cua.getApp(id)\`——第一次会弹 dsh-cua 的应用授权卡，用户同意后才有 App 对象：

\`\`\`ts
const app = await cua.getApp('<上一步看到的 id>')
const wins = await app.getWindows()
inspect(wins)
\`\`\`

在 \`wins\` 里找标题含「妙享桌面」的那扇窗（通常是「妙享桌面-<设备名> 的Xiaomi 14」），用它的 \`windowId\`：

\`\`\`ts
const win = await app.getWindow(wins.find(w => w.title.includes('妙享桌面')).windowId)
\`\`\`

不要凭窗口编号猜，先 \`inspect(wins)\` 自己看。找不到 app 时把 \`listApps()\` 的结果给主人看，问它位置。

## 基本循环

1. 先 \`phone_wake\`：确保手机已投屏、已解锁、画面就绪。
2. \`const shot = await win.getScreenshot()\` 再 \`inspect(shot)\`：看当前画面（\`shot.width\` / \`shot.height\` 是像素尺寸，\`shot.path\` 可读）。
3. 根据截图想好坐标（**截图像素** \`[x,y]\`），再用窗口对象操作：
   - \`await win.click([x, y])\` —— 默认后台点击；
   - \`await win.drag([x1,y1], [x2,y2])\` —— 拖动；
   - \`await win.pressKey('back')\` —— 仅当 \`cua.getCapabilities()\` 的 \`keyboard\` 列表支持这个键；
   - **不要调用 \`win.scroll(...)\`**（见下一节，用 \`phone_wheel\`）。
4. 动作后重新 \`inspect(await win.getScreenshot())\` 看结果，再决定下一步。不要盲操作。
5. 返回/关闭页面：用窗口内从右边缘向左的拖动，例如 \`await win.drag([shot.width - 3, Math.round(shot.height / 2)], [Math.round(shot.width * 0.3), Math.round(shot.height / 2)])\`，拖完重新截图确认。

\`cua_run_code\` 是 scoped TypeScript REPL：同一个 Agent 的 Node 环境是持久的（\`const app = ...\` 可以跨调用保留），\`inspect(...)\` 用来显示文字和截图；支持 top-level \`await\`，顶层 \`return\` 不行。环境损坏时可 \`process.exit(0)\`，下一次会重建 \`cua\`，但之前的对象要重新拿。

## 坐标与截图

- 坐标默认是**最新一次 screenshot 的像素坐标** \`[x,y]\`；必须先用 \`getScreenshot()\` 看过图。窗口大小变了旧坐标失效（会报 \`WINDOW_CHANGED\` / \`SCREENSHOT_REQUIRED\`，重新截图）。
- 也可以传 \`relative: true\` 用 0–999 的千分比，但只在刚做过覆盖该窗口的 AX 读或截图后才有效；一般直接用像素最稳。
- \`getScreenshot()\` 返回 \`{ path, width, height, ... }\`，\`inspect(...)\` 会让模型看到图。\`shot.width\`/\`shot.height\` 就是像素尺寸。
- 手机投屏窗口的 accessibility tree 可能几乎为空，不要依赖；截图是主要信息来源。
- 操作返回的 \`dispatched: true\` 只表示请求发出，不证明成功：重新 \`getScreenshot()\` 看结果。

## 滚动只能用 phone_wheel

dsh-cua-windows 的 \`window.scroll(...)\` **永远走系统指针**（没有 window-message 路线，也没有 \`useSystemInput\` 选项），不是后台操作。所以滚动一律用插件提供的 \`phone_wheel\`：

\`phone_wheel({ direction: 'down', notches: 3, at: '50,60', wait: 400 })\`

- \`direction\`: \`up\` / \`down\`
- \`notches\`: 1–10，默认 3
- \`at\`: \`"x,y"\` 画面区百分比（0–100）；默认 \`"50,50"\`
- \`wait\`: 滚动后等待毫秒，默认 400

返回可能带 \`scrolled\` / \`atEdge\` / \`notScrollable\`；\`stale_frame\` 时期重新 \`getScreenshot()\` 再试。非滚动任务不要用 \`phone_wheel\`。

## phone_wake 返回怎么读

| state | 含义 | 你该做什么 |
|---|---|---|
| \`ready\` / \`restored\` / \`started\` | 拿到真实画面（手机已解锁） | \`unlockRequired:false\`，可以继续用 cua |
| \`awaiting-unlock\` | 已连上，但手机锁屏 | \`unlockRequired:true\`，**请主人手动指纹解锁并等确认**；绝不代点 |
| \`connect-failed\` | 投屏连不上 | 让主人确认同局域网、手机端互联已开启 |
| \`screen-not-projected\` | 窗口在但画面空白 | 多半不在同一局域网；检查网络 |
| \`phone-not-found\` | 连窗口都没有 | 设备不在身边或不在同一局域网 |
| \`client-not-found\` / \`launch-failed\` | 客户端缺失或启动失败 | 请主人安装/手动打开一次 |

\`unlockRequired=true\` 时必须明确提醒主人在手机上手动完成指纹解锁，并等待主人确认「已解锁」后才继续。\`userPrompt\` 有内容要如实转告。\`ocrAvailable:false\` 时把 \`ocrMissing\` 的内容如实转告主人。\`s\` 是画面区像素尺寸，\`aspect\` 是宽高比（只用于排查）。\`timeoutMs\` 可选（3000–60000，默认 15000），一般不用传。

## dsh-cua 常用 API 速查

- \`await cua.getCapabilities()\`：看 \`methods\`、\`keyboard\`、\`systemInput\` 等。\`systemInput:false\` 时不要请求系统输入。
- \`await cua.listApps()\` / \`await cua.findApps(query)\` -> \`CuaAppInfo[]\`（\`id\`、\`displayName\`、\`isRunning\`、\`identity\`）
- \`await cua.getApp(selector)\` -> \`CuaApp\`：\`getWindows()\`、\`getWindow(windowId)\`、\`getAccessibilityTree()\`、\`launch()\`、\`activate()\`（别用）
- \`CuaWindow\`：\`getScreenshot()\` -> \`{path,width,height}\`；\`click(target, options?)\`；\`drag(from, to, options?)\`；\`pressKey(key, modifiers?, options?)\`；\`typeText(text)\`；\`paste(text)\`；\`getAccessibilityTree(...)\`
- \`click([x,y], { mouseButton: 'left', clickCount: 1, modifiers: [...], holdMs?: n })\`；\`pressKey('enter')\`；\`drag(...)\`
- **window.typeText / window.paste 在 Windows 上总是系统输入**（受 system-input 开关约束，不是后台）；非必要不要用，只有 \`cua.getCapabilities().systemInput === true\` 且用户明确同意时才可试。中文输入可能不生效，遇阻就请主人手动输入。
- 不要调用 \`window.scroll(...)\`；滚轮用 \`phone_wheel\`。

## 一个最小例子

\`\`\`ts
// 1) 先 phone_wake（看输入框下面的「手机权限」是否放行）；拿到 state 后再做下面
const caps = await cua.getCapabilities()
inspect(caps.methods)
const apps = await cua.listApps()
inspect(apps)
const app = await cua.getApp(apps.find(a => /小米|妙享/i.test(a.displayName ?? '')).id)
const wins = await app.getWindows()
inspect(wins)
const win = await app.getWindow(wins.find(w => w.title.includes('妙享桌面')).windowId)
inspect(await win.getScreenshot())
// 2) 看过截图后：await win.click([200, 500]); inspect(await win.getScreenshot())
\`\`\`

遇到卡住、权限不足或不确定的页面，停下来向主人报告并等待指示。
`
