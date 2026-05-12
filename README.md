# LingoDrop — 划词翻译 & 多语言单词本（macOS 桌面 App）

> 一个跑在你本机的菜单栏小程序：在**任何应用**（Safari、Chrome、PDF 阅读器、IDE、Slack…）选中任意外语文本 → 按 `⌥+D` → 自动翻译成中文 + 自动收藏到本地单词本，支持掌握度标记，导出到 CSV / Anki。
>
> 默认源语言**自动识别**（英、日、法、德、西、俄……），目标语言默认中文，可通过环境变量切换。

技术栈：**Electron + TypeScript + SQLite**。代码里加了较多注释，可以作为你学习 TypeScript / 桌面 App 开发的辅助材料。

---

## 你需要先装的东西（一次性）

1. **Node.js LTS**（建议 v20+）：[https://nodejs.org/](https://nodejs.org/)
   - 安装后命令行能跑 `node -v` 和 `npm -v`
2. （可选）**Xcode 命令行工具** —— macOS 上编译 `better-sqlite3` 原生模块需要：
   ```bash
   xcode-select --install
   ```

## 运行（开发模式）

```bash
cd app
npm install           # 第一次会装依赖（~1 分钟，含编译 better-sqlite3）
npm start             # 启动 App
```

启动后菜单栏会出现一个紫色 V 图标。

- **首次按 ⌥+D**：macOS 会弹"是否允许 LingoDrop 控制电脑"的对话框 → 点"系统设置" → 勾选 LingoDrop。这是读取选中文本所必需的（标准做法，Bob、欧路词典都这么做）。
- 第一次允许后，在**任何 App** 选中任意外语文本 → 按 `⌥+D` → 翻译浮窗会出现在光标附近，且自动入库。
- 点菜单栏 V 图标 → "打开单词本…" → 管理你收藏的所有词。

## 打包成 .app / .dmg 发布

```bash
cd app
npm run dist:mac      # 生成 release/ 下的 .dmg 和 .app
```

第一次打包会下载 Electron 二进制（~150MB）。完成后 `release/` 里就是可分发的 `.dmg`。把它发给朋友直接拖入应用程序文件夹即可使用。

> 想要苹果正式签名 + 公证（避免"无法打开因为来自身份不明开发者"提示）需要 Apple Developer 账号 + 一些配置，先不做。开发自用阶段右键 → 打开即可绕过。

---

## 全局快捷键

默认是 **`⌥+D`（Option+D）**。要换的话，启动前设环境变量：

```bash
LINGO_HOTKEY="Alt+Shift+T" npm start
```

格式参考 Electron Accelerator：`Cmd`、`Alt`、`Shift`、`Ctrl`、`CommandOrControl`、字母数字键。

## 翻译源 & 回退顺序

默认顺序：`google_free → ecdict → macos_dict → claude`，前一个失败就用后一个。

- **google_free** — Google Translate 免费 endpoint，无需任何配置，默认开启
- **ecdict** — 离线 ECDICT 词典（[skywind3000/ECDICT](https://github.com/skywind3000/ECDICT)）。下载 `ecdict.db` 后：
  ```bash
  LINGO_ECDICT_PATH=/path/to/ecdict.db npm start
  ```
- **macos_dict** — macOS 系统词典（自动可用，无需配置）
- **claude** — Anthropic Claude API。需要：
  ```bash
  cd app && npm install @anthropic-ai/sdk
  ANTHROPIC_API_KEY=sk-ant-xxxxx npm start
  ```
  Claude 的优势是难词/习语/句子级翻译质量好，还会给一句"中文记忆方法"。

调整顺序：

```bash
LINGO_TRANSLATORS_ORDER="claude,google_free,macos_dict,ecdict" npm start
```

> 主翻译源命中后，会再用 [Free Dictionary API](https://dictionaryapi.dev/) 自动补充音标和英文例句（仅对英文词条；非英文自动跳过）。

### 切换源语言 / 目标语言

```bash
LINGO_SOURCE_LANG=ja  LINGO_TARGET_LANG=zh-CN  npm start   # 日 → 中
LINGO_SOURCE_LANG=auto LINGO_TARGET_LANG=en    npm start   # 任意 → 英
LINGO_TARGET_LANG_NAME=英文 LINGO_TARGET_LANG=en npm start # 让 Claude 用英文做记忆提示
```

`LINGO_SOURCE_LANG` 默认 `auto`（让 Google 自动识别），`LINGO_TARGET_LANG` 默认 `zh-CN`。
`LINGO_TARGET_LANG_NAME` 是给 Claude prompt 看的人话语言名（默认"中文"）。

---

## 项目结构

```
EnglishVocabularyLearning/
├── README.md                         # 当前这份文档
└── app/                              # Electron 工程主体
    ├── package.json                  # 依赖 / npm scripts / electron-builder 打包配置
    ├── tsconfig.json                 # 主进程 + preload 的 TS 配置（CommonJS）
    ├── tsconfig.renderer.json        # 渲染进程的 TS 配置（ES Module）
    ├── scripts/copy-renderer.cjs     # 把 HTML/CSS 等非 .ts 资源拷到 dist
    ├── assets/                       # 应用图标 + 菜单栏托盘图标
    └── src/
        ├── shared/types.ts           # 主进程 / 渲染进程共享的类型定义
        ├── main/                     # 主进程（Node.js 环境）
        │   ├── index.ts              # App 入口：Tray + 窗口管理 + 热键
        │   ├── db.ts                 # better-sqlite3 单词本
        │   ├── selection.ts          # 全局快捷键 + 模拟 ⌘+C 读选中文本
        │   ├── ipc.ts                # IPC 路由（主 ↔ 渲染）
        │   ├── pipeline.ts           # 翻译回退管线（并行 race）
        │   └── translators/          # 4 个翻译源实现（google/ecdict/macOS/claude）
        ├── preload/index.ts          # 安全桥：暴露 window.lingo API 给页面
        └── renderer/                 # 渲染进程（Chromium 页面）
            ├── popup/                # 翻译浮窗（划词后跳出来的小窗）
            └── vocab/                # 单词本主界面
```

---

## TypeScript 学习路径建议（针对你的情况）

代码里我在关键文件加了"学习提示"注释，建议按以下顺序读：

1. **`src/shared/types.ts`** —— 看 TypeScript 的 `interface` / `type` / `union` 长什么样。这是 TS 最重要的能力：用类型描述数据形状。
2. **`src/main/db.ts`** —— 看 class、构造函数、`readonly`、私有字段。
3. **`src/main/translators/base.ts`** —— 看 interface 用来约定"插件"的形状（接口编程）。
4. **`src/main/pipeline.ts`** —— 看 `Record<K,V>`、数组方法、异步流程。
5. **`src/main/index.ts`** —— Electron 主进程的生命周期，窗口管理。
6. **`src/preload/index.ts`** —— 看 IPC 通讯的两种模式：invoke（请求-响应）vs on（推送）。
7. **`src/renderer/vocab/vocab.ts`** —— DOM 操作 + 事件绑定，纯前端逻辑。

可以再配合一份免费教材：[TypeScript Handbook 中文版](https://www.typescriptlang.org/zh/docs/handbook/intro.html)。

## 一些 Electron 知识点

- **Main 进程**：Node.js 环境，控制系统资源（文件、窗口、菜单、托盘、快捷键），全 App 唯一一个。
- **Renderer 进程**：每个窗口对应一个，Chromium 沙箱。只能通过 preload 暴露的"白名单 API"间接调用主进程。
- **Preload**：运行在 Renderer 启动前的桥接层，是 Renderer ↔ Main 通讯的安全中介。
- **IPC**：进程间通讯。`ipcMain.handle` 注册，`ipcRenderer.invoke` 调用。

---

## 已知限制 / 未来路线图

- **iOS 适配**：iOS 沙箱不允许后台监听选中文本。可行路径（后续做）：
  - 把后端 HTTP 服务暴露在 127.0.0.1 让 Mac 上的 iOS Safari 访问（仅同一局域网时管用）
  - 独立做一个 iOS Share Extension，从 Safari → 分享 → 你的 App → 翻译 + 入库
  - 做成 PWA 部署到自己的服务器
- **真"鼠标划词不按快捷键"**：需要 Accessibility 监听全局鼠标 up 事件 + 比较选区变化，复杂度更高。等 MVP 跑通再加。
- **间隔重复复习（SRS）**：当前只有掌握度标记，下一版加 Anki 风格的复习排程界面。
- **多语言**：当前只做了英 → 中。代码里 target 语言可配，加其他语对很容易。
- **代码签名 / 公证**：自用阶段可跳过，公开发布前必须做。

---

## 许可

个人使用，MIT。
