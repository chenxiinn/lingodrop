// 把 renderer 下的非 .ts 资源（html / css / 图片等）原样拷贝到 dist 对应位置。
// tsc 只编译 .ts，所以 HTML/CSS 需要这个脚本手动拷贝。
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const DST = path.join(__dirname, "..", "dist");

function copyRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else if (stat.isFile() && !src.endsWith(".ts")) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

copyRecursive(SRC, DST);
console.log("[copy-renderer] copied non-ts assets from src/ to dist/");
