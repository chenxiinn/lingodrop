// 翻译回退管线：并行 race —— 所有可用翻译源同时发起，第一个成功的返回。
//
// 学习提示：
//   - 老版本是串行回退（一个失败再试下一个），最坏情况要等几个 timeout 累加，UX 很差。
//   - 现在改成 Promise.race + 计数：所有源并行启动，谁先返回非空结果谁胜。
//   - 富化（FreeDict 补音标/例句）跟翻译主流程并行 race；若它先返回了富化结果，
//     直接合并；若翻译主流程先返回了，富化的延迟数据被丢弃。

import type { Translator } from "./translators/base";
import type { TranslationResult, TranslatorName } from "../shared/types";
import { GoogleFreeTranslator, enrichWithFreeDict } from "./translators/googleFree";
import { ECDictTranslator } from "./translators/ecdict";
import { MacOSDictTranslator } from "./translators/macosDict";
import { ClaudeTranslator } from "./translators/claude";

function isValidResult(r: TranslationResult | null): r is TranslationResult {
  if (!r) return false;
  const t = (r.translation || "").trim();
  // 兜底：JXA 偶尔会把未桥接的 ObjC 对象 toString 成 "[object Ref]" 之类，过滤掉
  if (/^\[object\s/i.test(t)) return false;
  return t.length > 0 || r.definitions.length > 0;
}

export class TranslationPipeline {
  constructor(private readonly translators: Translator[]) {}

  availableSources(): TranslatorName[] {
    return this.translators.filter((t) => t.available()).map((t) => t.name);
  }

  allSources(): TranslatorName[] {
    return this.translators.map((t) => t.name);
  }

  async translate(text: string): Promise<TranslationResult | null> {
    const clean = (text ?? "").trim();
    if (!clean) return null;
    const active = this.translators.filter((t) => t.available());
    if (active.length === 0) return null;

    const start = Date.now();
    console.log(`[pipeline] race start: ${active.map((t) => t.name).join(", ")}`);

    // 并行启动每个翻译源；用 Promise + 内部计数实现"首个有效结果胜出，全失败再 resolve(null)"。
    const winner = await new Promise<TranslationResult | null>((resolve) => {
      let pending = active.length;
      let settled = false;

      for (const t of active) {
        const t0 = Date.now();
        t.translate(clean)
          .then((r) => {
            const elapsed = Date.now() - t0;
            if (isValidResult(r)) {
              console.log(`[pipeline] ${t.name} OK in ${elapsed}ms`);
              if (!settled) {
                settled = true;
                resolve(r);
              }
            } else {
              console.log(`[pipeline] ${t.name} empty in ${elapsed}ms`);
              if (--pending === 0 && !settled) {
                settled = true;
                resolve(null);
              }
            }
          })
          .catch((e: unknown) => {
            console.warn(`[pipeline] ${t.name} threw after ${Date.now() - t0}ms:`, e);
            if (--pending === 0 && !settled) {
              settled = true;
              resolve(null);
            }
          });
      }
    });

    console.log(`[pipeline] race finished in ${Date.now() - start}ms, winner: ${winner?.source ?? "(none)"}`);

    if (!winner) return null;

    // 富化（补音标/例句）只在缺字段时跑，本身也有自己的超时
    if (!winner.phonetic || !winner.example) {
      try {
        return await enrichWithFreeDict(winner);
      } catch {
        return winner;
      }
    }
    return winner;
  }
}

/** 根据环境变量构造默认管线 */
export function buildDefaultPipeline(): TranslationPipeline {
  const orderEnv =
    process.env.LINGO_TRANSLATORS_ORDER ??
    "google_free,ecdict,macos_dict,claude";
  const order = orderEnv.split(",").map((s) => s.trim()).filter(Boolean);

  // 学习提示：Record<K, V> 是 TS 的内置类型，相当于"键为 K、值为 V 的对象"。
  const factory: Record<string, () => Translator> = {
    google_free: () => new GoogleFreeTranslator(),
    ecdict: () => new ECDictTranslator(),
    macos_dict: () => new MacOSDictTranslator(),
    claude: () => new ClaudeTranslator(),
  };

  const instances: Translator[] = [];
  for (const name of order) {
    const make = factory[name];
    if (!make) continue;
    try {
      instances.push(make());
    } catch (e) {
      console.warn(`[pipeline] failed to construct '${name}':`, e);
    }
  }
  return new TranslationPipeline(instances);
}
