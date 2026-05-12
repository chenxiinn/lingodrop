// Preload 脚本：在渲染进程页面加载前注入，把"安全且类型化的 API"暴露到 window.lingo
//
// 学习提示：
//   - 渲染进程（页面）默认是不能直接访问 Node.js / Electron 内部的（contextIsolation=true）
//   - 我们通过 contextBridge.exposeInMainWorld 暴露一个"白名单 API"
//   - 调用主进程方法用 ipcRenderer.invoke(channel, ...args) → 等于发起一次 RPC
//   - 接收主进程主动推送用 ipcRenderer.on(channel, handler)

import { contextBridge, ipcRenderer } from "electron";
import type { Mastery, TranslateResponse, WordRow, TranslatePushPayload } from "../shared/types";

const api = {
  translate: (
    text: string,
    opts?: { save?: boolean; context?: string; url?: string; title?: string }
  ): Promise<TranslateResponse> => ipcRenderer.invoke("lingo:translate", text, opts),

  listWords: (): Promise<WordRow[]> => ipcRenderer.invoke("lingo:listWords"),

  updateMastery: (word: string, mastery: Mastery): Promise<boolean> =>
    ipcRenderer.invoke("lingo:updateMastery", word, mastery),

  deleteWord: (word: string): Promise<boolean> =>
    ipcRenderer.invoke("lingo:deleteWord", word),

  clearAll: (): Promise<number> => ipcRenderer.invoke("lingo:clearAll"),

  exportCSV: (): Promise<string> => ipcRenderer.invoke("lingo:exportCSV"),
  exportAnki: (): Promise<string> => ipcRenderer.invoke("lingo:exportAnki"),
  exportJSON: (): Promise<string> => ipcRenderer.invoke("lingo:exportJSON"),
  importJSON: (text: string): Promise<number> =>
    ipcRenderer.invoke("lingo:importJSON", text),

  availableSources: (): Promise<string[]> =>
    ipcRenderer.invoke("lingo:availableSources"),

  closePopup: (): Promise<void> => ipcRenderer.invoke("lingo:closePopup"),

  // 鼠标移入 popup：暂停自动隐藏；移出：重新开始倒计时
  pingStayOpen: (): void => ipcRenderer.send("lingo:popupStayOpen"),
  pingAutoHide: (): void => ipcRenderer.send("lingo:popupAutoHide"),

  // 主进程主动推送：翻译完成（popup 窗口监听）
  onTranslated: (cb: (p: TranslatePushPayload) => void): (() => void) => {
    const handler = (_e: unknown, payload: TranslatePushPayload) => cb(payload);
    ipcRenderer.on("popup:translated", handler);
    return () => ipcRenderer.removeListener("popup:translated", handler);
  },
  onLoading: (cb: (p: { text: string }) => void): (() => void) => {
    const handler = (_e: unknown, payload: { text: string }) => cb(payload);
    ipcRenderer.on("popup:loading", handler);
    return () => ipcRenderer.removeListener("popup:loading", handler);
  },
  onError: (cb: (p: { text: string; error: string }) => void): (() => void) => {
    const handler = (_e: unknown, payload: { text: string; error: string }) => cb(payload);
    ipcRenderer.on("popup:error", handler);
    return () => ipcRenderer.removeListener("popup:error", handler);
  },
  // 主进程推送：单词列表有变化（vocab 主界面监听刷新）
  onListChanged: (cb: () => void): (() => void) => {
    const handler = () => cb();
    ipcRenderer.on("lingo:listChanged", handler);
    return () => ipcRenderer.removeListener("lingo:listChanged", handler);
  },
};

contextBridge.exposeInMainWorld("vocab", api);
