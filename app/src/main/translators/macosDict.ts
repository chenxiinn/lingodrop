// 翻译源 3：macOS 系统词典
//
// 通过 osascript 调用 macOS 内置的 Dictionary Services 框架，拿到系统词典里的释义。
// 这是 Bob、欧路词典等都在用的成熟方案，无需额外网络，无需 API key。
// 唯一前提：用户系统是 macOS。

import { execFile } from "node:child_process";
import * as os from "node:os";
import type { Translator } from "./base";
import type { TranslationResult } from "../../shared/types";

function runOsascript(script: string, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script],
      { timeout: timeoutMs },
      (err, stdout, stderr) => {
        if (err) reject(stderr || err);
        else resolve(stdout);
      }
    );
    child.on("error", reject);
  });
}

export class MacOSDictTranslator implements Translator {
  readonly name = "macos_dict" as const;

  available(): boolean {
    return os.platform() === "darwin";
  }

  async translate(text: string): Promise<TranslationResult | null> {
    if (!this.available()) return null;
    // 使用 JXA（JavaScript for Automation）调用 CoreServices 的 DCSCopyTextDefinition
    //
    // 这里坑比较多：DCSCopyTextDefinition 返回的是 CFStringRef，JXA 默认 ObjC.unwrap
    // 拿到的可能是个未桥接的 Ref（被 toString 成 "[object Ref]"）。需要显式包成
    // NSString 再取 .js 属性，才能稳定拿到 JS 字符串。
    const safeText = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const script = `
      ObjC.import('Foundation');
      ObjC.import('CoreServices');
      (function() {
        var word = "${safeText}";
        if (!word) return "";
        var nsWord = $.NSString.alloc.initWithUTF8String(word);
        if (!nsWord || nsWord.isNil()) return "";
        var range = $.NSMakeRange(0, nsWord.length);
        var defRef = $.DCSCopyTextDefinition($(), nsWord, range);
        if (!defRef) return "";
        // 策略 1：把 CFStringRef 包成 NSString 取 .js
        try {
          var ns = $.NSString.alloc.initWithString(defRef);
          if (ns && !ns.isNil()) {
            var s = ns.js;
            if (typeof s === "string" && s.length > 0) return s;
          }
        } catch (e) {}
        // 策略 2：兜底 unwrap
        try {
          var u = ObjC.unwrap(defRef);
          if (typeof u === "string") return u;
        } catch (e) {}
        return "";
      })();
    `;
    try {
      const out = await runOsascript(script);
      const def = (out || "").trim();
      if (!def) return null;
      // 防御：如果返回的还是 [object Ref] 这种垃圾，就当查不到
      if (/^\[object/.test(def)) {
        console.warn("[macosDict] got bridge garbage:", def);
        return null;
      }
      return {
        word: text,
        translation: def,
        phonetic: "",
        example: "",
        definitions: [],
        source: this.name,
      };
    } catch (e) {
      console.warn("[macosDict] lookup failed:", e);
      return null;
    }
  }
}
