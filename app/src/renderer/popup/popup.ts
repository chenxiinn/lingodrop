// popup.ts —— 渲染进程逻辑（运行在 Chromium 沙箱中）
//
// 学习提示：
//   - 这里能直接使用 DOM API（document.getElementById 等），因为 tsconfig 里 lib 包含了 "DOM"。
//   - 业务能力通过 preload 暴露的 `window.vocab` 调用，不直接访问 Node。
//   - 主进程会通过 IPC 推送 3 类事件：loading / translated / error。

// 注意：路径 `../../shared/types` 是相对 src/ 目录的；编译后 dist 会保持相同相对结构。
import type { Mastery, TranslatePushPayload, WordRow } from "../../shared/types";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const ui = {
  word: $("word"),
  phonetic: $("phonetic"),
  mastery: $<HTMLButtonElement>("mastery"),
  close: $<HTMLButtonElement>("close"),
  loading: $("loading"),
  body: $("body"),
  translation: $("translation"),
  defs: $<HTMLUListElement>("defs"),
  example: $("example"),
  source: $("source"),
  error: $("error"),
};

let currentWord = "";

function setMasteryButton(m: Mastery): void {
  const map: Record<Mastery, string> = {
    new: "📘 new",
    learning: "🟡 learning",
    mastered: "✅ mastered",
  };
  ui.mastery.textContent = map[m];
  ui.mastery.dataset.mastery = m;
}

function nextMastery(cur: Mastery): Mastery {
  return cur === "new" ? "learning" : cur === "learning" ? "mastered" : "new";
}

function showLoading(text: string): void {
  currentWord = text;
  ui.word.textContent = text;
  ui.phonetic.textContent = "";
  ui.body.style.display = "none";
  ui.error.style.display = "none";
  ui.loading.style.display = "block";
}

function showError(text: string, error: string): void {
  currentWord = text;
  ui.word.textContent = text;
  ui.phonetic.textContent = "";
  ui.body.style.display = "none";
  ui.loading.style.display = "none";
  ui.error.style.display = "block";
  ui.error.textContent = error;
}

function showTranslation(payload: TranslatePushPayload): void {
  const { result, stored } = payload;
  currentWord = result.word;

  ui.loading.style.display = "none";
  ui.error.style.display = "none";
  ui.body.style.display = "block";

  ui.word.textContent = result.word;
  ui.phonetic.textContent = result.phonetic ? ` ${result.phonetic}` : "";
  ui.translation.textContent = result.translation || "(无翻译结果)";

  ui.defs.innerHTML = "";
  for (const d of result.definitions ?? []) {
    const li = document.createElement("li");
    if (d.pos) {
      const em = document.createElement("em");
      em.textContent = `${d.pos}. `;
      li.appendChild(em);
    }
    li.appendChild(document.createTextNode((d.terms ?? []).join("，")));
    ui.defs.appendChild(li);
  }

  ui.example.textContent = result.example ? `例：${result.example}` : "";
  ui.source.textContent = result.source ? `来源：${result.source}` : "";

  setMasteryButton(((stored as WordRow | undefined)?.mastery ?? "new") as Mastery);
}

// ----- 事件绑定 -----

ui.close.addEventListener("click", () => {
  window.vocab.closePopup();
});

ui.mastery.addEventListener("click", async () => {
  if (!currentWord) return;
  const cur = (ui.mastery.dataset.mastery as Mastery) || "new";
  const next = nextMastery(cur);
  const ok = await window.vocab.updateMastery(currentWord, next);
  if (ok) setMasteryButton(next);
});

// 主进程推送 3 类事件
window.vocab.onLoading(({ text }) => showLoading(text));
window.vocab.onError(({ text, error }) => showError(text, error));
window.vocab.onTranslated((payload) => showTranslation(payload));

// Esc 关闭 popup（更顺手）
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.vocab.closePopup();
});
