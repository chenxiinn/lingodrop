// IPC（主进程 ↔ 渲染进程通讯）路由注册
//
// 学习提示：
//   - Electron 的安全模型：渲染进程（页面）不能直接调 Node.js / 系统 API。
//     必须通过 preload 暴露的"白名单 API"调用主进程，主进程再回值。
//   - 这里我们用 `ipcMain.handle(channel, handler)` 注册可 await 的接口。
//     渲染进程通过 `ipcRenderer.invoke(channel, ...args)` 调用。
//   - 主进程主动推送（如热键触发翻译完成后通知 popup 窗口）走 `webContents.send`。

import { BrowserWindow, ipcMain } from "electron";
import * as fs from "node:fs";
import type { WordsDB } from "./db";
import type { TranslationPipeline } from "./pipeline";
import type { Mastery, WordRow } from "../shared/types";

export function registerIPC(deps: {
  db: WordsDB;
  pipeline: TranslationPipeline;
  getPopupWindow: () => BrowserWindow | null;
  getVocabWindow: () => BrowserWindow | null;
  scheduleAutoHide?: () => void;
  cancelAutoHide?: () => void;
}): void {
  const { db, pipeline } = deps;

  // ----- 翻译（带可选自动入库） -----
  ipcMain.handle(
    "vocab:translate",
    async (_e, text: string, opts?: { save?: boolean; context?: string; url?: string; title?: string }) => {
      const result = await pipeline.translate(text);
      if (!result) {
        return {
          ok: false,
          availableSources: pipeline.availableSources(),
          error: "all translators failed",
        };
      }
      let stored: WordRow | undefined;
      if (opts?.save !== false) {
        stored = db.upsert({
          word: result.word,
          translation: result.translation,
          phonetic: result.phonetic,
          example: result.example,
          definitions: result.definitions,
          source: result.source,
          context: opts?.context,
          url: opts?.url,
          title: opts?.title,
        });
      }
      return {
        ok: true,
        availableSources: pipeline.availableSources(),
        result,
        stored,
      };
    }
  );

  // ----- 列表 -----
  ipcMain.handle("vocab:listWords", () => db.list());

  // ----- 掌握度 / 删除 / 清空 -----
  ipcMain.handle("vocab:updateMastery", (_e, word: string, mastery: Mastery) =>
    db.setMastery(word, mastery)
  );
  ipcMain.handle("vocab:deleteWord", (_e, word: string) => db.delete(word));
  ipcMain.handle("vocab:clearAll", () => db.clearAll());

  // ----- 导出 / 导入 -----
  ipcMain.handle("vocab:exportJSON", () => {
    const payload = {
      exportedAt: Date.now(),
      version: 1,
      words: db.list(),
    };
    return JSON.stringify(payload, null, 2);
  });

  ipcMain.handle("vocab:exportCSV", () => {
    const rows: string[][] = [
      ["word", "translation", "phonetic", "example", "source", "mastery", "lookupCount", "addedAt", "lastSeenAt", "firstContext", "firstUrl"],
    ];
    for (const w of db.list()) {
      const ctx = w.contexts[0];
      rows.push([
        w.word, w.translation, w.phonetic, w.example, w.source,
        w.mastery, String(w.lookupCount), String(w.addedAt), String(w.lastSeenAt),
        ctx?.text ?? "", ctx?.url ?? "",
      ]);
    }
    const escape = (s: string) =>
      /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    // 带 BOM 让 Excel 正确识别 UTF-8
    return "﻿" + rows.map((r) => r.map(escape).join(",")).join("\n");
  });

  ipcMain.handle("vocab:exportAnki", () => {
    const lines = ["#separator:tab", "#html:true", "#columns:Front\tBack\tTags"];
    for (const w of db.list()) {
      const frontParts = [w.word];
      if (w.phonetic) frontParts.push(w.phonetic);
      const front = frontParts.join(" ");

      const backParts: string[] = [];
      if (w.translation) backParts.push(w.translation);
      if (w.definitions.length) {
        backParts.push(
          w.definitions
            .map((d) => (d.pos ? `${d.pos}. ` : "") + d.terms.join("，"))
            .join("<br>")
        );
      }
      if (w.example) backParts.push(`<i>e.g. ${w.example}</i>`);
      const ctx = w.contexts[0];
      if (ctx?.text) backParts.push(`<small>${ctx.text}</small>`);
      const back = backParts.join("<br><br>");

      const tags = `vocab-helper mastery-${w.mastery}`;
      lines.push(
        [front, back, tags]
          .map((s) => s.replace(/\t/g, " ").replace(/\n/g, "<br>"))
          .join("\t")
      );
    }
    return lines.join("\n");
  });

  ipcMain.handle("vocab:importJSON", (_e, text: string) => {
    const data = JSON.parse(text) as { words?: WordRow[] | Record<string, WordRow> };
    let rows: Partial<WordRow>[] = [];
    if (Array.isArray(data.words)) {
      rows = data.words;
    } else if (data.words && typeof data.words === "object") {
      rows = Object.values(data.words);
    } else if (Array.isArray(data as unknown as WordRow[])) {
      rows = data as unknown as WordRow[];
    }
    return db.importMerge(rows);
  });

  // ----- 元信息 -----
  ipcMain.handle("vocab:availableSources", () => pipeline.availableSources());
  ipcMain.handle("vocab:allSources", () => pipeline.allSources());

  // ----- 用于 popup 弹完后让 vocab 主界面刷新 -----
  ipcMain.handle("vocab:notifyVocabRefresh", () => {
    const w = deps.getVocabWindow();
    w?.webContents.send("vocab:listChanged");
  });

  // ----- popup 自身关闭 -----
  ipcMain.handle("vocab:closePopup", () => {
    deps.getPopupWindow()?.hide();
  });

  // ----- popup hover 行为：进入时挂起自动隐藏；离开时恢复 -----
  ipcMain.on("vocab:popupStayOpen", () => {
    deps.cancelAutoHide?.();
  });
  ipcMain.on("vocab:popupAutoHide", () => {
    deps.scheduleAutoHide?.();
  });

  // 保留备用：允许保存任意文件（导出场景可不用对话框时调用）
  ipcMain.handle("vocab:writeFile", (_e, filePath: string, content: string) => {
    fs.writeFileSync(filePath, content, "utf-8");
    return true;
  });
}
