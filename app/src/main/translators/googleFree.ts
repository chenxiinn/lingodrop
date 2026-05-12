// 翻译源 1：Google 翻译免费 endpoint（无需 API key）
//
// 这个端点是 Google Translate 网页/iOS 客户端在用的非公开接口，
// 返回的 JSON 数组里 [0] 是分段翻译，[1] 是单词时的词性 + 释义列表。

import type { Translator } from "./base";
import type { TranslationResult } from "../../shared/types";

export class GoogleFreeTranslator implements Translator {
  readonly name = "google_free" as const;
  private readonly sourceLang: string;
  private readonly targetLang: string;

  constructor(
    targetLang: string = process.env.LINGO_TARGET_LANG ?? "zh-CN",
    sourceLang: string = process.env.LINGO_SOURCE_LANG ?? "auto",
  ) {
    this.targetLang = targetLang;
    this.sourceLang = sourceLang;
  }

  available(): boolean {
    return true;
  }

  async translate(text: string): Promise<TranslationResult | null> {
    const url =
      "https://translate.googleapis.com/translate_a/single" +
      `?client=gtx&sl=${encodeURIComponent(this.sourceLang)}` +
      `&tl=${encodeURIComponent(this.targetLang)}` +
      "&dt=t&dt=bd&dt=md&q=" + encodeURIComponent(text);

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as unknown[];

      const seg0 = Array.isArray(data[0]) ? (data[0] as unknown[][]) : [];
      const translation = seg0
        .map((s) => (Array.isArray(s) && typeof s[0] === "string" ? s[0] : ""))
        .join("")
        .trim();

      const seg1 = Array.isArray(data[1]) ? (data[1] as unknown[][]) : [];
      const definitions = seg1.map((entry) => ({
        pos: typeof entry[0] === "string" ? entry[0] : "",
        terms: Array.isArray(entry[1])
          ? (entry[1] as unknown[]).map((t) => String(t))
          : [],
      }));

      if (!translation && definitions.length === 0) return null;
      return {
        word: text,
        translation,
        phonetic: "",
        example: "",
        definitions,
        source: this.name,
      };
    } catch (e) {
      console.warn("[googleFree] translate failed:", e);
      return null;
    }
  }
}

/**
 * Free Dictionary API（dictionaryapi.dev）—— 不作为主翻译源，仅在主源命中后
 * 补全音标和例句。它只支持英语单词，对其他语言自动跳过。
 */
export async function enrichWithFreeDict(
  result: TranslationResult
): Promise<TranslationResult> {
  if (result.phonetic && result.example) return result;
  // Free Dictionary API 仅覆盖英文单词；非英文直接跳过富化
  if (!/^[a-zA-Z][a-zA-Z'\-]*$/.test(result.word)) return result;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(
      "https://api.dictionaryapi.dev/api/v2/entries/en/" +
        encodeURIComponent(result.word.toLowerCase()),
      { signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return result;
    const data = (await res.json()) as Array<{
      phonetic?: string;
      phonetics?: { text?: string }[];
      meanings?: { definitions?: { example?: string }[] }[];
    }>;
    if (!Array.isArray(data) || data.length === 0) return result;
    const entry = data[0];
    if (!result.phonetic) {
      result.phonetic =
        entry.phonetic ||
        entry.phonetics?.find((p) => p.text)?.text ||
        "";
    }
    if (!result.example) {
      outer: for (const m of entry.meanings ?? []) {
        for (const d of m.definitions ?? []) {
          if (d.example) {
            result.example = d.example;
            break outer;
          }
        }
      }
    }
    return result;
  } catch {
    return result;
  }
}
