// 全局热键 + 选中文本捕获
//
// 工作原理（macOS）：
//   1. 注册全局快捷键（默认 ⌥+D）
//   2. 按下时，先备份当前剪贴板内容
//   3. 用 osascript 模拟 ⌘+C，把当前选中的文本拷到剪贴板
//   4. 读取剪贴板新内容 → 这就是用户选中的文本
//   5. 恢复原剪贴板（不打扰用户的复制工作流）
//
// 这个方案需要用户授权"辅助功能"（系统设置 → 隐私与安全 → 辅助功能 → 添加 VocabHelper）
// 首次模拟按键时 macOS 会自动弹权限对话框。

import { clipboard, globalShortcut } from "electron";
import { execFile } from "node:child_process";
import * as os from "node:os";

const COPY_DELAY_MS = 120; // 等系统完成 ⌘+C 的时间，太短会拿到旧内容

function runOsascript(script: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/osascript",
      ["-e", script],
      { timeout: 3000 },
      (err, _stdout, stderr) => {
        if (err) reject(stderr || err);
        else resolve();
      }
    );
  });
}

async function simulateCopyMac(): Promise<void> {
  // 使用 AppleScript 模拟 System Events 触发 ⌘+C
  await runOsascript(`tell application "System Events" to keystroke "c" using {command down}`);
}

/**
 * 抓取用户当前选中的文本（任何 App）。
 * 如果未授权辅助功能或没有选中文本，返回空字符串。
 */
export async function captureSelectedText(): Promise<string> {
  if (os.platform() !== "darwin") {
    // 非 macOS：退化为读当前剪贴板（用户可手动 ⌘+C 后按热键）
    return clipboard.readText() || "";
  }
  const saved = clipboard.readText();
  // 清空剪贴板，便于检测"是否真的发生了拷贝"
  clipboard.writeText("");
  try {
    await simulateCopyMac();
  } catch (e) {
    console.warn("[selection] simulate copy failed:", e);
    clipboard.writeText(saved);
    return "";
  }
  // 等系统完成
  await new Promise((r) => setTimeout(r, COPY_DELAY_MS));
  const captured = clipboard.readText();
  // 恢复原剪贴板
  setTimeout(() => clipboard.writeText(saved), 50);
  return captured || "";
}

export type HotkeyHandler = (text: string) => void;

/**
 * 注册全局快捷键。Electron 的 globalShortcut.register 接受字符串形式的快捷键，
 * 例如 "Alt+D"、"CommandOrControl+Shift+T"。
 */
export class HotkeyManager {
  private currentAccelerator: string | null = null;
  constructor(private readonly handler: HotkeyHandler) {}

  register(accelerator: string): boolean {
    this.unregister();
    const ok = globalShortcut.register(accelerator, async () => {
      try {
        const text = await captureSelectedText();
        if (text && text.trim()) this.handler(text.trim());
      } catch (e) {
        console.warn("[hotkey] capture failed:", e);
      }
    });
    if (ok) this.currentAccelerator = accelerator;
    return ok;
  }

  unregister(): void {
    if (this.currentAccelerator) {
      globalShortcut.unregister(this.currentAccelerator);
      this.currentAccelerator = null;
    }
  }
}
