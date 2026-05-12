// 翻译源接口定义。每个翻译源都实现这个 interface，pipeline 负责按顺序调度。
//
// 学习提示：
//   - `interface` 用来描述"对象长什么样"。任何具有这些字段/方法的对象都被视为
//     这个 interface 的实现（TypeScript 的结构化类型，"鸭子类型"）。
//   - 异步函数返回 Promise<T>，调用方用 await 拿到 T。失败应该返回 null，让
//     pipeline 知道要回退到下一个源。

import type { TranslationResult, TranslatorName } from "../../shared/types";

export interface Translator {
  readonly name: TranslatorName;
  /** 是否可用（依赖文件存在 / 环境变量 / API key 等条件） */
  available(): boolean;
  /** 翻译一个文本。失败/无结果时返回 null。 */
  translate(text: string): Promise<TranslationResult | null>;
}

export function isSingleWord(text: string): boolean {
  return /^[a-zA-Z][a-zA-Z'\-]*$/.test(text || "");
}
