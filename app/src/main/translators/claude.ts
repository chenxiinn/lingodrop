// 翻译源 4：Claude（Anthropic）AI 翻译
//
// 用于难词、习语、句子级翻译。需要环境变量 ANTHROPIC_API_KEY。
// 我们用 `optionalDependencies` 引入 `@anthropic-ai/sdk`，
// 如果用户没装/没 key，这个翻译源就报告 unavailable，pipeline 自动跳过。

import type { Translator } from "./base";
import type { Definition, TranslationResult } from "../../shared/types";

interface LLMJson {
  translation?: string;
  phonetic?: string;
  definitions?: Definition[];
  example?: string;
  memory_tip?: string;
}

export class ClaudeTranslator implements Translator {
  readonly name = "claude" as const;
  private client: any = null;          // 运行时再加载，避免无 key 用户报错
  private readonly model: string;

  constructor(model = "claude-haiku-4-5-20251001") {
    this.model = model;
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return;
    try {
      // 学习提示：require 是 CommonJS 风格的同步导入。
      // 这里用 require 而不是 import 是为了让"未安装该包"时只是 client=null，
      // 而不是让整个文件加载失败。
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const sdk = require("@anthropic-ai/sdk");
      const Anthropic = sdk.default ?? sdk.Anthropic ?? sdk;
      this.client = new Anthropic({ apiKey });
    } catch {
      this.client = null;
    }
  }

  available(): boolean {
    return this.client !== null;
  }

  async translate(text: string): Promise<TranslationResult | null> {
    if (!this.client) return null;
    const target = process.env.LINGO_TARGET_LANG_NAME ?? "中文";
    const prompt =
      `你是一个多语言-${target}词典助手。请先自动识别输入是什么语言，再把它翻译成${target}，` +
      `并附带词性、音标（如果适用，IPA / 拼音 / 假名等）、一个简短的原文例句以及一句${target}记忆方法。` +
      "如果输入是整句话或短语，definitions 可以为空数组。严格用以下 JSON 输出，不要有任何额外文本：\n" +
      '{"translation": "...", "phonetic": "...", "definitions": [{"pos": "n.", ' +
      '"terms": ["释义1","释义2"]}], "example": "...", "memory_tip": "..."}\n\n' +
      "原文输入：" + text + "\n";

    try {
      const msg = await this.client.messages.create({
        model: this.model,
        max_tokens: 400,
        messages: [{ role: "user", content: prompt }],
      });
      const raw: string = (msg.content ?? [])
        .filter((b: any) => b.type === "text")
        .map((b: any) => b.text as string)
        .join("")
        .trim();
      const match = /\{[\s\S]+\}/.exec(raw);
      if (!match) return null;
      const data = JSON.parse(match[0]) as LLMJson;
      let example = data.example ?? "";
      if (data.memory_tip) {
        example = (example + (example ? "\n" : "") + "记忆：" + data.memory_tip).trim();
      }
      return {
        word: text,
        translation: data.translation ?? "",
        phonetic: data.phonetic ?? "",
        example,
        definitions: data.definitions ?? [],
        source: this.name,
      };
    } catch (e) {
      console.warn("[claude] translate failed:", e);
      return null;
    }
  }
}
