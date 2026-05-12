// 单词本的 SQLite 存储层。
//
// 学习提示：
//   - `better-sqlite3` 是同步 API（不需要 await），性能比 `sqlite3` 包好很多，
//     特别适合在 Electron 这种单 App 的本地场景。
//   - 我们把 JSON 字段（definitions、contexts）序列化成字符串存进 TEXT 列，
//     读出来再 JSON.parse —— 对于个人单词本这种规模完全够用。

import Database from "better-sqlite3";
import * as path from "node:path";
import * as fs from "node:fs";
import type { Definition, Mastery, WordContext, WordRow } from "../shared/types";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS words (
    word          TEXT PRIMARY KEY,            -- 小写键
    display       TEXT NOT NULL,               -- 原大小写
    translation   TEXT NOT NULL DEFAULT '',
    phonetic      TEXT NOT NULL DEFAULT '',
    example       TEXT NOT NULL DEFAULT '',
    definitions   TEXT NOT NULL DEFAULT '[]',  -- JSON
    source        TEXT NOT NULL DEFAULT '',
    mastery       TEXT NOT NULL DEFAULT 'new',
    lookup_count  INTEGER NOT NULL DEFAULT 1,
    added_at      INTEGER NOT NULL,
    last_seen_at  INTEGER NOT NULL,
    contexts      TEXT NOT NULL DEFAULT '[]'   -- JSON
);
CREATE INDEX IF NOT EXISTS idx_added_at  ON words(added_at DESC);
CREATE INDEX IF NOT EXISTS idx_mastery   ON words(mastery);
`;

export function normalizeKey(word: string): string {
  return (word ?? "").trim().toLowerCase();
}

interface RawRow {
  word: string;
  display: string;
  translation: string;
  phonetic: string;
  example: string;
  definitions: string;
  source: string;
  mastery: Mastery;
  lookup_count: number;
  added_at: number;
  last_seen_at: number;
  contexts: string;
}

function rowToWord(r: RawRow): WordRow {
  let definitions: Definition[] = [];
  let contexts: WordContext[] = [];
  try { definitions = JSON.parse(r.definitions || "[]") as Definition[]; } catch { /* noop */ }
  try { contexts = JSON.parse(r.contexts || "[]") as WordContext[]; } catch { /* noop */ }
  return {
    word: r.display,
    translation: r.translation,
    phonetic: r.phonetic,
    example: r.example,
    definitions,
    source: (r.source as WordRow["source"]) || "",
    mastery: r.mastery,
    lookupCount: r.lookup_count,
    addedAt: r.added_at,
    lastSeenAt: r.last_seen_at,
    contexts,
  };
}

export interface UpsertInput {
  word: string;
  translation?: string;
  phonetic?: string;
  example?: string;
  definitions?: Definition[];
  source?: string;
  context?: string;
  url?: string;
  title?: string;
}

export class WordsDB {
  private readonly db: Database.Database;

  constructor(filePath: string) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new Database(filePath);
    this.db.pragma("journal_mode = WAL"); // 并发更友好的日志模式
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  get(word: string): WordRow | null {
    const row = this.db
      .prepare("SELECT * FROM words WHERE word = ?")
      .get(normalizeKey(word)) as RawRow | undefined;
    return row ? rowToWord(row) : null;
  }

  list(): WordRow[] {
    const rows = this.db
      .prepare("SELECT * FROM words ORDER BY added_at DESC")
      .all() as RawRow[];
    return rows.map(rowToWord);
  }

  count(): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM words").get() as { n: number };
    return r.n;
  }

  countByMastery(): Record<Mastery, number> {
    const rows = this.db
      .prepare("SELECT mastery, COUNT(*) AS n FROM words GROUP BY mastery")
      .all() as { mastery: Mastery; n: number }[];
    const out: Record<Mastery, number> = { new: 0, learning: 0, mastered: 0 };
    for (const r of rows) out[r.mastery] = r.n;
    return out;
  }

  upsert(input: UpsertInput): WordRow {
    const key = normalizeKey(input.word);
    if (!key) throw new Error("empty word");
    const now = Date.now();
    const newCtx: WordContext | null = input.context
      ? { text: input.context, url: input.url ?? "", title: input.title ?? "", at: now }
      : null;

    const existing = this.db
      .prepare("SELECT * FROM words WHERE word = ?")
      .get(key) as RawRow | undefined;

    if (existing) {
      let contexts: WordContext[] = [];
      try { contexts = JSON.parse(existing.contexts || "[]") as WordContext[]; } catch {}
      if (newCtx) contexts = [newCtx, ...contexts].slice(0, 5);
      this.db
        .prepare(
          `UPDATE words SET
              translation  = CASE WHEN translation = '' THEN ? ELSE translation END,
              phonetic     = CASE WHEN phonetic    = '' THEN ? ELSE phonetic    END,
              example      = CASE WHEN example     = '' THEN ? ELSE example     END,
              definitions  = CASE WHEN definitions IN ('[]','') THEN ? ELSE definitions END,
              source       = CASE WHEN source      = '' THEN ? ELSE source      END,
              lookup_count = lookup_count + 1,
              last_seen_at = ?,
              contexts     = ?
            WHERE word = ?`
        )
        .run(
          input.translation ?? "",
          input.phonetic ?? "",
          input.example ?? "",
          JSON.stringify(input.definitions ?? []),
          input.source ?? "",
          now,
          JSON.stringify(contexts),
          key
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO words
            (word, display, translation, phonetic, example, definitions, source,
             mastery, lookup_count, added_at, last_seen_at, contexts)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'new', 1, ?, ?, ?)`
        )
        .run(
          key,
          input.word,
          input.translation ?? "",
          input.phonetic ?? "",
          input.example ?? "",
          JSON.stringify(input.definitions ?? []),
          input.source ?? "",
          now,
          now,
          JSON.stringify(newCtx ? [newCtx] : [])
        );
    }

    return this.get(input.word) as WordRow;
  }

  setMastery(word: string, mastery: Mastery): boolean {
    if (!["new", "learning", "mastered"].includes(mastery)) {
      throw new Error("invalid mastery");
    }
    const r = this.db
      .prepare("UPDATE words SET mastery = ? WHERE word = ?")
      .run(mastery, normalizeKey(word));
    return r.changes > 0;
  }

  delete(word: string): boolean {
    const r = this.db.prepare("DELETE FROM words WHERE word = ?").run(normalizeKey(word));
    return r.changes > 0;
  }

  clearAll(): number {
    const r = this.db.prepare("DELETE FROM words").run();
    return r.changes;
  }

  /** 从外部导入：已存在的词条不覆盖（合并策略） */
  importMerge(rows: Partial<WordRow>[]): number {
    let n = 0;
    const insert = this.db.transaction((list: Partial<WordRow>[]) => {
      for (const r of list) {
        const w = r.word;
        if (!w) continue;
        if (this.get(w)) continue;
        this.upsert({
          word: w,
          translation: r.translation,
          phonetic: r.phonetic,
          example: r.example,
          definitions: r.definitions,
          source: r.source ?? "",
        });
        if (r.mastery && r.mastery !== "new") this.setMastery(w, r.mastery);
        n += 1;
      }
    });
    insert(rows);
    return n;
  }
}
