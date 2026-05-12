// Electron 主进程入口。
//
// 这是 App 的"大脑"：启动菜单栏 Tray、注册全局快捷键、管理两个窗口
//   - popup 窗口：翻译完成后弹出的小浮窗，跟随鼠标位置
//   - vocab 窗口：单词本管理（按需打开）
//
// 学习提示：Electron 有两类进程
//   1. Main 进程（这个文件所在）：唯一一个，Node.js 环境，控制窗口和系统资源
//   2. Renderer 进程：每个窗口一个，Chromium 环境，跑 UI（HTML/CSS/JS）
//   两者通过 preload + IPC 通讯。

import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  screen,
  shell,
  dialog,
} from "electron";
import * as path from "node:path";
import * as fs from "node:fs";
import { WordsDB } from "./db";
import { buildDefaultPipeline, TranslationPipeline } from "./pipeline";
import { HotkeyManager } from "./selection";
import { registerIPC } from "./ipc";
import type { TranslatePushPayload } from "../shared/types";

let tray: Tray | null = null;
let popupWin: BrowserWindow | null = null;
let vocabWin: BrowserWindow | null = null;
let db: WordsDB;
let pipeline: TranslationPipeline;
let hotkey: HotkeyManager;
let popupAutoHideTimer: NodeJS.Timeout | null = null;

const DEFAULT_HOTKEY = process.env.VOCAB_HOTKEY ?? "Alt+D";
const POPUP_AUTO_HIDE_MS = Number(process.env.VOCAB_POPUP_AUTO_HIDE_MS ?? "10000");

function scheduleAutoHide(): void {
  if (popupAutoHideTimer) clearTimeout(popupAutoHideTimer);
  if (POPUP_AUTO_HIDE_MS <= 0) return; // 设为 0 可关闭自动隐藏
  popupAutoHideTimer = setTimeout(() => {
    if (popupWin && !popupWin.isDestroyed() && popupWin.isVisible()) {
      popupWin.hide();
    }
  }, POPUP_AUTO_HIDE_MS);
}

function cancelAutoHide(): void {
  if (popupAutoHideTimer) {
    clearTimeout(popupAutoHideTimer);
    popupAutoHideTimer = null;
  }
}

function dbPath(): string {
  return path.join(app.getPath("userData"), "words.db");
}

// ---------- popup window ----------

function createPopupWindow(): BrowserWindow {
  const isMac = process.platform === "darwin";
  const w = new BrowserWindow({
    width: 360,
    height: 240,
    show: false,
    frame: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    transparent: false,
    skipTaskbar: true,
    // macOS 上用 panel 窗口：浮动小窗，不抢焦点，不出现在 Dock/Cmd+Tab。
    // 这是给"翻译浮窗 / 拾色器"这类工具窗的官方推荐做法。
    ...(isMac ? { type: "panel" as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isMac) {
    // 关键：让 popup 跟随用户当前 Space 显示，而不是停留在 App 创建时所在的 Space。
    // 没有这一行的话，全局快捷键弹出来的浮窗会跑到"桌面"那个 Space 去。
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // 用更高的窗口层级，确保盖在 Safari/Chrome/IDE 上面
    w.setAlwaysOnTop(true, "floating");
  }

  w.loadFile(path.join(__dirname, "..", "renderer", "popup", "index.html"));
  // 关键：popup 失焦（用户点了其他地方）就隐藏
  w.on("blur", () => {
    if (!w.isDestroyed() && w.isVisible()) {
      w.hide();
      cancelAutoHide();
    }
  });
  // 鼠标移入 popup 期间不自动隐藏（用户正在看），离开后重启计时
  w.webContents.on("dom-ready", () => {
    w.webContents.executeJavaScript(`
      document.body.addEventListener('mouseenter', () => {
        window.vocab && window.vocab.pingStayOpen && window.vocab.pingStayOpen();
      });
      document.body.addEventListener('mouseleave', () => {
        window.vocab && window.vocab.pingAutoHide && window.vocab.pingAutoHide();
      });
    `).catch(() => { /* ignore */ });
  });
  if (process.env.VOCAB_DEV === "1") {
    w.webContents.openDevTools({ mode: "detach" });
  }
  return w;
}

function showPopupAtCursor(): void {
  if (!popupWin) popupWin = createPopupWindow();
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const { width: ww, height: wh } = popupWin.getBounds();
  // 默认放在光标右下；超出屏幕则上移/左移
  let x = cursor.x + 12;
  let y = cursor.y + 12;
  if (x + ww > display.workArea.x + display.workArea.width) {
    x = cursor.x - ww - 12;
  }
  if (y + wh > display.workArea.y + display.workArea.height) {
    y = cursor.y - wh - 12;
  }
  popupWin.setBounds({ x: Math.round(x), y: Math.round(y), width: ww, height: wh });
  // 用 show() 而不是 showInactive()：panel 类型不会抢应用级焦点（Safari 仍在前台），
  // 但 popup 自己会成为 key window，因此用户点 popup 之外的地方会触发 'blur' 事件 → 隐藏。
  popupWin.show();
  scheduleAutoHide();
}

// ---------- vocab window ----------

function openVocabWindow(): void {
  if (vocabWin && !vocabWin.isDestroyed()) {
    vocabWin.show();
    vocabWin.focus();
    return;
  }
  vocabWin = new BrowserWindow({
    width: 720,
    height: 640,
    title: "我的单词本",
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  vocabWin.loadFile(path.join(__dirname, "..", "renderer", "vocab", "index.html"));
  vocabWin.on("closed", () => { vocabWin = null; });
  if (process.env.VOCAB_DEV === "1") {
    vocabWin.webContents.openDevTools({ mode: "detach" });
  }
}

// ---------- tray ----------

function buildTrayIcon(): Electron.NativeImage {
  // 优先用 assets/iconTemplate.png；缺省则用 PNG 占位
  const candidates = [
    path.join(__dirname, "..", "..", "assets", "iconTemplate.png"),
    path.join(__dirname, "..", "..", "assets", "icon.png"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      img.setTemplateImage(true);  // macOS 适配明暗模式
      return img;
    }
  }
  return nativeImage.createEmpty();
}

function setupTray(): void {
  tray = new Tray(buildTrayIcon());
  tray.setToolTip("VocabHelper — 划词翻译 & 单词本");

  const menu = Menu.buildFromTemplate([
    {
      label: `翻译当前选中文本  ${DEFAULT_HOTKEY}`,
      click: () => triggerTranslateFromSelection(),
    },
    { type: "separator" },
    { label: "打开单词本…", click: () => openVocabWindow() },
    {
      label: "翻译源状态",
      submenu: pipeline.allSources().map((name) => ({
        label: `${name} ${pipeline.availableSources().includes(name) ? "✓" : "✗"}`,
        enabled: false,
      })),
    },
    { type: "separator" },
    {
      label: "授权指南（macOS 辅助功能）",
      click: () => {
        dialog.showMessageBox({
          type: "info",
          message: "需要授权辅助功能",
          detail:
            "首次使用全局快捷键时，macOS 会询问是否允许 VocabHelper 控制电脑。\n\n" +
            "若错过了弹窗：系统设置 → 隐私与安全 → 辅助功能 → 把 VocabHelper 勾选。",
          buttons: ["打开系统设置", "好"],
        }).then((r) => {
          if (r.response === 0) {
            shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
          }
        });
      },
    },
    { type: "separator" },
    { label: "退出", role: "quit" },
  ]);
  tray.setContextMenu(menu);

  // 左键点击 = 触发翻译
  tray.on("click", () => triggerTranslateFromSelection());
}

// ---------- 翻译触发 ----------

async function triggerTranslateFromSelection(): Promise<void> {
  // hotkey 也走这里，复用逻辑
  const { captureSelectedText } = await import("./selection");
  const text = await captureSelectedText();
  if (!text || !text.trim()) return;
  await translateAndShowPopup(text.trim());
}

async function translateAndShowPopup(text: string): Promise<void> {
  console.log(`[translate] "${text}" — start`);
  showPopupAtCursor();

  // 等 popup 页面真的加载完了再发 IPC。第一次启动时页面可能还在加载，
  // 这时 send() 会被静默丢掉，导致 popup 一直停在默认状态。
  const ensureLoaded = async () => {
    if (!popupWin) return;
    if (popupWin.webContents.isLoading()) {
      await new Promise<void>((resolve) => {
        popupWin!.webContents.once("did-finish-load", () => resolve());
      });
    }
  };
  await ensureLoaded();
  popupWin?.webContents.send("popup:loading", { text });

  const result = await pipeline.translate(text);
  if (!result) {
    console.warn(`[translate] "${text}" — all sources failed. Available: ${pipeline.availableSources().join(",") || "(none)"}`);
    popupWin?.webContents.send("popup:error", {
      text,
      error: `所有翻译源都失败了。已配置：${pipeline.allSources().join(", ")}；当前可用：${pipeline.availableSources().join(", ") || "无"}`,
    });
    return;
  }
  console.log(`[translate] "${text}" — got from ${result.source}: ${result.translation.slice(0, 40)}`);
  const stored = db.upsert({
    word: result.word,
    translation: result.translation,
    phonetic: result.phonetic,
    example: result.example,
    definitions: result.definitions,
    source: result.source,
  });

  const payload: TranslatePushPayload = { result, stored };
  popupWin?.webContents.send("popup:translated", payload);
  vocabWin?.webContents.send("vocab:listChanged");
}

// ---------- 生命周期 ----------

app.whenReady().then(() => {
  db = new WordsDB(dbPath());
  pipeline = buildDefaultPipeline();

  popupWin = createPopupWindow();

  registerIPC({
    db,
    pipeline,
    getPopupWindow: () => popupWin,
    getVocabWindow: () => vocabWin,
    scheduleAutoHide,
    cancelAutoHide,
  });

  hotkey = new HotkeyManager(async (text) => translateAndShowPopup(text));
  const ok = hotkey.register(DEFAULT_HOTKEY);
  if (!ok) {
    console.warn(`[main] failed to register hotkey ${DEFAULT_HOTKEY}`);
  }

  setupTray();

  // macOS: 即使没有窗口也不退出（菜单栏 App 行为）
  app.on("window-all-closed", (e: Electron.Event) => e.preventDefault());
});

app.on("will-quit", () => {
  hotkey?.unregister();
  db?.close();
});
