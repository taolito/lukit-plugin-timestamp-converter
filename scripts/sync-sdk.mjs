#!/usr/bin/env node
/**
 * 将已安装的 @taolito/lukit-plugin-sdk 浏览器版同步到插件根目录 lukit-sdk.js
 * 若尚未执行 npm install，则保留仓库内置的最新 lukit-sdk.js 零构建运行。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const silent = process.argv.includes("--silent");

const candidates = [
  path.join(rootDir, "node_modules", "@taolito", "lukit-plugin-sdk", "lukit-sdk.js"),
  path.join(rootDir, "node_modules", "@taolito", "lukit-plugin-sdk", "dist", "lukit-sdk.js"),
];

const found = candidates.find((p) => fs.existsSync(p));
const target = path.join(rootDir, "lukit-sdk.js");

if (found) {
  fs.copyFileSync(found, target);
  if (!silent) {
    console.log(`✅ 已从 @taolito/lukit-plugin-sdk 同步 ${path.relative(rootDir, found)} -> lukit-sdk.js`);
  }
} else if (!silent) {
  console.log("ℹ️ 未检测到 node_modules/@taolito/lukit-plugin-sdk，继续使用项目内置的 lukit-sdk.js");
}
