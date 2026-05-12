// 主进程（Node）和渲染进程（Chromium 页面）共享的类型定义。
//
// 学习提示：TypeScript 中 `interface` 和 `type` 都能定义对象结构。
// 大多数场景两者通用；`interface` 更适合"对象 / 类"，可以被多次声明合并；
// `type` 更通用，能表达联合类型、字面量、映射类型等。这里我们大多用 interface。

export type Mastery = "new" | "learning" | "mastered";

export type TranslatorName =
  | "google_free"
  | "ecdict"
  | "macos_dict"
  | "claude";

/** 单条释义（词性 + 释义条目） */
export interface Definition {
  pos: string;        // 词性，例如 "n.", "v.", "adj."
  terms: string[];    // 该词性下的多个释义
}

/** 单次翻译的返回结构（不含存储相关字段） */
export interface TranslationResult {
  word: string;             // 原词
  translation: string;      // 主翻译
  phonetic: string;         // 音标（可能为空）
  example: string;          // 例句（可能为空）
  definitions: Definition[];
  source: TranslatorName | "";  // 哪个翻译源命中
}

/** 一条出现上下文 */
export interface WordContext {
  text: string;
  url?: string;
  title?: string;
  at: number;    // 毫秒时间戳
}

/** 单词本里一条完整记录（DB 行映射） */
export interface WordRow {
  word: string;             // 显示形式（原大小写）
  translation: string;
  phonetic: string;
  example: string;
  definitions: Definition[];
  source: TranslatorName | "";
  mastery: Mastery;
  lookupCount: number;
  addedAt: number;
  lastSeenAt: number;
  contexts: WordContext[];
}

/** 渲染进程通过 preload 桥访问主进程的 API 定义 */
export interface LingoAPI {
  // ----- 调用主进程的 RPC -----
  translate: (
    text: string,
    opts?: { save?: boolean; context?: string; url?: string; title?: string }
  ) => Promise<TranslateResponse>;
  listWords: () => Promise<WordRow[]>;
  updateMastery: (word: string, mastery: Mastery) => Promise<boolean>;
  deleteWord: (word: string) => Promise<boolean>;
  clearAll: () => Promise<number>;
  exportCSV: () => Promise<string>;
  exportAnki: () => Promise<string>;
  exportJSON: () => Promise<string>;
  importJSON: (text: string) => Promise<number>;
  availableSources: () => Promise<TranslatorName[] | string[]>;
  closePopup: () => Promise<void>;
  pingStayOpen: () => void;
  pingAutoHide: () => void;

  // ----- 主进程推过来的事件订阅（返回值是取消订阅函数）-----
  onTranslated: (cb: (payload: TranslatePushPayload) => void) => () => void;
  onLoading: (cb: (payload: { text: string }) => void) => () => void;
  onError: (cb: (payload: { text: string; error: string }) => void) => () => void;
  onListChanged: (cb: () => void) => () => void;
}

export interface TranslateResponse {
  ok: boolean;
  result?: TranslationResult;
  stored?: WordRow;
  availableSources: TranslatorName[];
  error?: string;
}

export interface TranslatePushPayload {
  result: TranslationResult;
  stored: WordRow;
}

declare global {
  // 让 window.lingo 在渲染进程里有类型提示
  interface Window {
    lingo: LingoAPI;
  }
}
