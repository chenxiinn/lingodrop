// vocab.ts —— 单词本管理界面（渲染进程）
//
// 学习提示：
//   - 这是一个纯 DOM 操作的小应用，没用任何前端框架，便于你逐行理解。
//   - 所有数据来自主进程：window.lingo.* 调用走 IPC。
//   - 主进程会推送 lingo:listChanged 事件（来自 popup 自动收藏后），我们自动刷新。

import type { Mastery, WordRow } from "../../shared/types";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const ui = {
  total: $("total"),
  masteredCount: $("mastered-count"),
  search: $<HTMLInputElement>("search"),
  filterMastery: $<HTMLSelectElement>("filter-mastery"),
  sort: $<HTMLSelectElement>("sort"),
  list: $("word-list"),
  rowTpl: $<HTMLTemplateElement>("row-tpl"),

  exportCsv: $<HTMLButtonElement>("export-csv"),
  exportAnki: $<HTMLButtonElement>("export-anki"),
  exportJson: $<HTMLButtonElement>("export-json"),
  importJson: $<HTMLButtonElement>("import-json"),
  importFile: $<HTMLInputElement>("import-file"),
  clearAll: $<HTMLButtonElement>("clear-all"),
};

let words: WordRow[] = [];

async function loadAll(): Promise<void> {
  words = await window.lingo.listWords();
  render();
}

function applyFilters(): WordRow[] {
  const q = ui.search.value.trim().toLowerCase();
  const m = ui.filterMastery.value;
  const sort = ui.sort.value;

  let arr = words.filter((w) => {
    if (m !== "all" && w.mastery !== m) return false;
    if (!q) return true;
    return (
      w.word.toLowerCase().includes(q) ||
      (w.translation || "").toLowerCase().includes(q)
    );
  });

  arr.sort((a, b) => {
    switch (sort) {
      case "oldest": return a.addedAt - b.addedAt;
      case "count":  return b.lookupCount - a.lookupCount;
      case "alpha":  return a.word.localeCompare(b.word);
      case "recent":
      default:       return b.addedAt - a.addedAt;
    }
  });
  return arr;
}

function render(): void {
  ui.total.textContent = String(words.length);
  ui.masteredCount.textContent = String(
    words.filter((w) => w.mastery === "mastered").length
  );

  const filtered = applyFilters();
  ui.list.innerHTML = "";

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = words.length
      ? "没有匹配的单词"
      : "还没有收藏单词。\n按 ⌥+D 在任何 App 中划词翻译试试 👋";
    ui.list.appendChild(empty);
    return;
  }

  for (const w of filtered) {
    const node = ui.rowTpl.content.cloneNode(true) as DocumentFragment;
    const row = node.querySelector(".row") as HTMLDivElement;

    (node.querySelector(".word") as HTMLElement).textContent = w.word;
    (node.querySelector(".phonetic") as HTMLElement).textContent = w.phonetic || "";
    (node.querySelector(".count") as HTMLElement).textContent = `× ${w.lookupCount}`;
    (node.querySelector(".source") as HTMLElement).textContent = w.source ? `[${w.source}]` : "";
    (node.querySelector(".trans") as HTMLElement).textContent = w.translation || "";

    const ctxEl = node.querySelector(".ctx") as HTMLElement;
    const firstCtx = w.contexts[0];
    if (firstCtx) {
      ctxEl.textContent = firstCtx.text;
      ctxEl.title = firstCtx.text + (firstCtx.url ? `\n— ${firstCtx.url}` : "");
    }

    const masterySel = node.querySelector(".mastery") as HTMLSelectElement;
    masterySel.value = w.mastery;
    masterySel.addEventListener("change", async () => {
      const ok = await window.lingo.updateMastery(w.word, masterySel.value as Mastery);
      if (ok) {
        w.mastery = masterySel.value as Mastery;
        ui.masteredCount.textContent = String(
          words.filter((x) => x.mastery === "mastered").length
        );
      }
    });

    (node.querySelector(".del") as HTMLButtonElement).addEventListener("click", async () => {
      if (!confirm(`确定删除单词「${w.word}」？`)) return;
      const ok = await window.lingo.deleteWord(w.word);
      if (ok) {
        words = words.filter((x) => x.word !== w.word);
        render();
      }
    });

    // 双击行 → 重新翻译（覆盖更丰富内容）
    row.addEventListener("dblclick", async () => {
      await window.lingo.translate(w.word, { save: true });
      await loadAll();
    });

    ui.list.appendChild(node);
  }
}

// ----- 导出/导入 -----

function tsTag(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function download(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

ui.exportCsv.addEventListener("click", async () => {
  const content = await window.lingo.exportCSV();
  download(`lingodrop-${tsTag()}.csv`, content, "text/csv;charset=utf-8");
});
ui.exportAnki.addEventListener("click", async () => {
  const content = await window.lingo.exportAnki();
  download(`lingodrop-anki-${tsTag()}.txt`, content, "text/plain;charset=utf-8");
});
ui.exportJson.addEventListener("click", async () => {
  const content = await window.lingo.exportJSON();
  download(`lingodrop-backup-${tsTag()}.json`, content, "application/json");
});

ui.importJson.addEventListener("click", () => ui.importFile.click());
ui.importFile.addEventListener("change", async (e) => {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;
  const text = await file.text();
  try {
    const n = await window.lingo.importJSON(text);
    alert(`导入完成，新增 ${n} 个条目（已存在的词条不会被覆盖）`);
    await loadAll();
  } catch (err) {
    alert(`导入失败：${(err as Error).message}`);
  }
  target.value = "";
});

ui.clearAll.addEventListener("click", async () => {
  if (!confirm("确定要清空所有单词吗？此操作不可撤销。建议先导出 JSON 备份。")) return;
  await window.lingo.clearAll();
  await loadAll();
});

// ----- 事件 -----

ui.search.addEventListener("input", render);
ui.filterMastery.addEventListener("change", render);
ui.sort.addEventListener("change", render);

window.lingo.onListChanged(() => loadAll());

loadAll();
