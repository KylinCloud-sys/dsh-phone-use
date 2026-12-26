# dsh-phone-use

**dsh-cua 的薄补丁插件**：只补 dsh-cua 没有的两项手机能力——`phone_wake`（后台唤起/恢复小米互联）和 `phone_wheel`（后台滚轮）。其他所有手机界面操作（截图看屏、点击、拖动、输入、按键）一律通过 dsh-cua 的 `cua_run_code` + `cua` 对象完成，按本插件注册的 `phone` 技能手册执行。

> 从 0.9.0 起，`phone_wake` 的每次调用由输入框下方「手机权限」三档硬开关决定（禁止 / 允许一次 / 永久允许，默认禁止）；`phone_wheel` 不设开关。需要先启用 DSH 自带的 dsh-cua（Windows provider）和 `computer-use` 技能。

## 它提供什么

| 能力 | 说明 |
|---|---|
| `phone_wake` | 全后台唤起/恢复小米互联（跨屏协作）并等待真实手机画面。返回 state / unlockRequired 等状态 |
| `phone_wheel` | 在手机画面上后台滚轮（`WM_MOUSEWHEEL`，不移动真实鼠标）。dsh-cua 的 `scroll` 永远是系统指针，所以它没有这个能力 |
| `phone` 技能 | 一份 cua 操作手册：怎么用 `cua.listApps()` / `cua.getApp()` / `app.getWindows()` / `win.getScreenshot()` / `win.click()` 操作手机画面 |

除以上两个 MCP 工具外，没有任何手机 UI 工具。找窗口、截图、点击、拖动、按键全部用 dsh-cua 的 `cua_run_code`。

## 支持范围

内置的小米互联（跨屏协作 / 妙享桌面）通道不用 root，手机端不装东西。手机权限三档开关只约束 `phone_wake`，不约束 adb 等其它手机操作方式。其他品牌暂无计划；`scripts/phone.ps1` 中带 `Mi` 的命名专指小米通道。

## 安装

前提：Windows 10/11；已装小米电脑管家（小米互联）并完成过一次和手机的配对/授权；DSH 的 dsh-cua（Windows）已启用；建议装简体中文 OCR 语言包（`phone_wake` 的「正在连接 / 加载失败 / 手机解锁」判定靠它）。

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

常用参数：

| 参数 | 作用 |
|---|---|
| （无） | 常规安装：复制到 profile |
| `-Profile web` | 装到指定 profile，默认自动选 `desktop` |
| `-Link` | 开发模式：改用软链接，改源码即时生效 |
| `-Uninstall` | 卸载：清除登记项和安装目录 |
| `-SkipInstall` | 跳过 pnpm install |

然后**重启 DSH 并新建一个会话**。装好后应看到两个工具：`mcp__phone__phone_wake`、`mcp__phone__phone_wheel`，以及技能 `phone`。输入框右下方有「手机权限」三档下拉（按会话生效）。

自检：`node scripts/mcp-test.mjs`（只做 MCP 握手并核对工具清单）；`node scripts/selfcheck.mjs`（环境自检，会真的后台点一下屏幕中心）；`node scripts/ruler-test.mjs`（标尺合成测试）。

## 怎么用

1. 先读 `phone` 技能（以及 `computer-use` 技能——调用任何 cua 前必须读）。
2. 先调 `phone_wake`。它返回 `unlockRequired:false`（`ready` / `restored` / `started`）表示画面已就绪、手机已解锁，可以用 cua 操作；返回 `unlockRequired:true`（`awaiting-unlock`）时必须提醒主人**在手机上手动指纹解锁**并等主人确认「已解锁」后才继续。插件绝不点击锁屏、授权、配对按钮。
3. 用 `cua_run_code` 的 `cua` 对象找手机窗口并操作（详见技能手册）：

```ts
const apps = await cua.listApps()
inspect(apps)
const app = await cua.getApp(apps.find(a => /小米|妙享/i.test(a.displayName ?? '')).id)
const wins = await app.getWindows()
inspect(wins)
const win = await app.getWindow(wins.find(w => w.title.includes('妙享桌面')).windowId)
inspect(await win.getScreenshot())
```

4. 需要滚动时用 `phone_wheel`，因为 dsh-cua-windows 的 `window.scroll(...)` 永远走系统指针、不是后台：

```json
{"direction":"down","notches":3,"at":"50,60","wait":400}
```

`notches` 1–10（默认 3），`at` 是画面区百分比 `"x,y"`（默认 `"50,50"`），`wait` 默认 400。返回可能带 `scrolled` / `atEdge` / `notScrollable` / `stale_frame`。

### phone_wake 的状态

| state | 含义 | 下一步 |
|---|---|---|
| `ready` / `restored` / `started` | 真实画面已就绪（非空白） | `unlockRequired:false`，可用 cua 操作 |
| `awaiting-unlock` | 已连上，但手机锁屏 | `unlockRequired:true`：请主人手动指纹解锁并等确认 |
| `screen-not-projected` | 窗口在但画面纯空白 | 多半不在同一局域网；检查网络（此时不用解锁） |
| `phone-not-found` | 连画面窗口都没有 | 设备不在附近或不在同一局域网 |
| `connect-failed` | 连不上（加载失败 / 10 秒仍在连接） | 让主人确认同局域网、手机端互联已开 |
| `client-not-found` / `launch-failed` | 客户端缺失或启动失败 | 请主人安装/手动打开一次 |

`phone_wake` 的判定顺序：纯色 → 动态 → OCR，每 2 秒一套、共 5 套（10 秒）。`ocrAvailable:false` 时按其 `ocrMissing` 提示主人安装 OCR 语言包。

## 权限（硬门）

**「手机权限」是宿主级三档开关，在输入框下方「手机权限」里改，按会话生效：**

| 档位 | `phone_wake` 的行为 |
|---|---|
| 禁止（默认） | 宿主 `tools/pre-execute` 直接返回 `{kind:'deny'}`，不会执行 |
| 允许一次 | 这一次放行；放行后立刻自动回到「禁止」 |
| 永久允许 | 本会话内一直放行，直到改回「禁止」 |

开关状态在 `index.js` 的宿主内存里，通过 `webServer` 的 `/phone-use/wake-policy` 路由读写；`client/wake-permission.js` 只负责在 `conversation.input.right` 槽位显示和提交选择，绕不过 `tools/pre-execute` 这个硬门。`phone_wheel` 没有独立开关——手机已经连上就说明手机权限已经通过，不再弹任何审批。`config.json` 现在只认：

```json
{ "invertWheel": false }
```

`invertWheel:true` 用于个别小米互联版本滚轮方向相反的情况。

`cua.getApp(...)` 第一次选应用时 dsh-cua 自己还会弹应用授权卡（独立于手机权限），按提示让用户选择。

## 文件与架构

| 文件 | 职责 |
|---|---|
| `index.js` | 注册 `tools/pre-execute` 手机权限硬门 + `/phone-use/wake-policy` 路由 + `phone` 技能 + MCP server |
| `client/wake-permission.js` | 输入框下方「手机权限」三档开关（`conversation.input.right` 槽位） |
| `mcp/server.mjs` | MCP stdio server，只定义 `phone_wake` 与 `phone_wheel` |
| `skill-content.mjs` | `phone` 技能正文：cua 操作手机手册（含硬规则） |
| `scripts/phone.ps1` | 底层执行器（只经 MCP 的这两个工具暴露 wake/wheel 路径） |
| `config.json` | 仅 `invertWheel` |

## 排错

| 现象 | 原因 / 处理 |
|---|---|
| 装了但没工具 | 一定要**新开会话**；旧会话的工具清单不会刷新 |
| 没看到 `phone_wake` / `phone_wheel` | 确认 DSH dsh-cua 已启用、插件已装；只应有这两个 MCP 工具 |
| `phone_wake` 被拒绝 | 看输入框下方「手机权限」是不是「禁止」：改成「允许一次」或「永久允许」再试 |
| `window not found` | 小米互联没开或没投出手机画面：先 `phone_wake` |
| 点击没反应 | 用 `win.getScreenshot()` 重新看；确认用的是最新 screenshot 的像素坐标 |
| 中文没进去 | dsh-cua-windows 的 typeText/paste 总是系统输入且不一定生效；请主人手动输入 |
| PowerShell 报奇怪的语法错 | 编辑过 `.ps1` 后确认文件仍是 UTF-8 **带 BOM** |

## 免责声明

- 本插件通过窗口消息模拟输入，作用于**你自己的电脑和手机**，请只在有权操作的设备上使用。
- 自动化操作存在误触可能（例如点错按钮、误发消息）。「手机权限」是降低风险，不是消除风险；涉及支付、发送、删除等不可逆操作时请自行确认。
- 作者不对因使用本插件造成的任何直接或间接损失负责。
- 与小米公司无关，「小米互联」「妙享桌面」等名称归其各自所有者。

## 许可

MIT
