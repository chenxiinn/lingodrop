// 翻译源 2：本地离线词典（ECDICT）
//
// ECDICT 是开源中英词典：https://github.com/skywind3000/ECDICT
// 用户下载 `ecdict.db`（SQLite 格式）后，把路径设到环境变量 LINGO_ECDICT_PATH，
// 即可离线查词。表结构默认是 `stardict`，字段包括 word / phonetic / translation / pos 等。

import * as fs from "node:fs";
import Database from "better-sqlite3";
import type { Translator } from "./base";
import { isSingleWord } from "./base";
import type { Definition, TranslationResult } from "../../shared/types";

interface StardictRow {
  word: string;
  phonetic: string | null;
  translation: string | null;
  pos: string | null;
}

export class ECDictTranslator implements Translator {
  readonly name = "ecdict" as const;
  private readonly path: string | null;
  private db: Database.Database | null = null;

  constructor(dbPath?: string) {
    this.path = dbPath ?? process.env.LINGO_ECDICT_PATH ?? null;
  }

  available(): boolean {
    if (!this.path) return false;
    try {
      return fs.statSync(this.path).isFile();
    } catch {
      return false;
    }
  }

  private getDb(): Database.Database | null {
    if (!this.available() || !this.path) return null;
    if (!this.db) {
      try {
        this.db = new Database(this.path, { readonly: true });
      } catch (e) {
        console.warn("[ecdict] open failed:", e);
        return null;
      }
    }
    return this.db;
  }

  async translate(text: string): Promise<TranslationResult | null> {
    if (!isSingleWord(text)) return null;
    const db = this.getDb();
    if (!db) return null;
    let row: StardictRow | undefined;
    try {
      row = db
        .prepare("SELECT word, phonetic, translation, pos FROM stardict WHERE word = ? COLLATE NOCASE LIMIT 1")
        .get(text) as StardictRow | undefined;
    } catch (e) {
      console.warn("[ecdict] query failed:", e);
      return null;
    }
    if (!row) return null;

    const rawTranslation = (row.translation || "").trim();
    if (!rawTranslation) return null;

    const definitions: Definition[] = [];
    for (const line of rawTranslation.split("\n")) {
      const t = line.trim();
      if (!t) continue;
      const m = /^(\w+\.)\s*(.+)$/.exec(t);
      if (m) definitions.push({ pos: m[1].replace(/\.$/, ""), terms: [m[2]] });
    }
    const flat = rawTranslation.split("\n").map((s) => s.trim()).filter(Boolean).join(" ");

    return {
      word: text,
      translation: flat,
      phonetic: (row.phonetic || "").trim(),
      example: "",
      definitions,
      source: this.name,
    };
  }
}
