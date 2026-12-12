// 把共享内核的 React 包打到本仓库 web/vendor/，并同步 package.json 的依赖路径。
//
// 用法（在 web/ 目录）：npm run vendor:kit
//
// 版本以仓库根 Cargo.toml 的 `danmaku-kit = "=x.y.z"` 为准，与 Rust 依赖同源：
// 前端包和 crate 永远是同一个版本，避免两边漂移。脚本会先确认 DanmakuKit
// 检出在该版本的 tag 上，再重新构建、打包并安装。

import { execFileSync, execSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = resolve(webDir, "..");
const kitDir = resolve(repoDir, "..", "DanmakuKit");
const vendorDir = join(webDir, "vendor");

function run(command, args, options = {}) {
  // 经 `npm run vendor:kit` 调用时 npm_execpath 指向 npm-cli.js，用 node 直接跑，
  // 避免 Windows 上 spawn .cmd 的兼容问题。
  if (command === "npm" && process.env.npm_execpath) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
      encoding: "utf8",
      stdio: "inherit",
      ...options,
    });
    return;
  }
  // 直接 `node scripts/vendor-kit.mjs` 时没有 npm_execpath：Windows 上 npm 是 .cmd，
  // 只能整条命令交给 shell。参数都是脚本内固定值，不涉及外部输入。
  const line = [command, ...args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ");
  execSync(line, { encoding: "utf8", stdio: "inherit", ...options });
}

function read(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", ...options }).trim();
}

const manifest = readFileSync(join(repoDir, "Cargo.toml"), "utf8");
const version = manifest.match(/^\s*danmaku-kit\s*=\s*"=([^"]+)"/m)?.[1];
if (!version) {
  throw new Error('根 Cargo.toml 缺少 `danmaku-kit = "=x.y.z"` 依赖声明');
}
console.log(`==> 共享内核版本 ${version}`);

// 只提醒不阻断：联调时允许前端包比 tag 新，但发布前两者应当一致。
// 比较 packages/ui 的 tree，而不是提交号：tag 之后改 Rust 或文档不影响前端产物。
try {
  const tagTree = read("git", ["-C", kitDir, "rev-parse", `v${version}:packages/ui`]);
  const headTree = read("git", ["-C", kitDir, "rev-parse", "HEAD:packages/ui"]);
  if (tagTree !== headTree) {
    console.warn(`警告：${kitDir} 的 packages/ui 与 v${version} 不同，前端包内容可能与 crate 版本不一致`);
  }
} catch {
  console.warn(`警告：无法校验 ${kitDir} 的 v${version} tag`);
}

run("npm", ["--prefix", kitDir, "run", "build"]);

const tarballName = `danmaku-kit-ui-${version}.tgz`;
const packDir = mkdtempSync(join(tmpdir(), "danmaku-kit-ui-"));
try {
  run("npm", ["pack", "--workspace", "@danmaku-kit/ui", "--pack-destination", packDir], {
    cwd: kitDir,
  });
  const packed = readdirSync(packDir).filter((name) => name.endsWith(".tgz"));
  if (packed.length !== 1 || packed[0] !== tarballName) {
    throw new Error(`预期 ${tarballName}，实际打包结果：${packed.join(", ") || "空"}`);
  }
  // 旧的 tgz 一并清掉，vendor/ 里只保留当前版本。
  for (const name of readdirSync(vendorDir)) {
    if (name.endsWith(".tgz")) rmSync(join(vendorDir, name));
  }
  // 临时目录和仓库可能不在同一个盘，跨盘 rename 会 EXDEV，改用复制。
  copyFileSync(join(packDir, packed[0]), join(vendorDir, tarballName));
} finally {
  rmSync(packDir, { recursive: true, force: true });
}

const packageJsonPath = join(webDir, "package.json");
const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
packageJson.dependencies["@danmaku-kit/ui"] = `file:vendor/${tarballName}`;
writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);

run("npm", ["install"], { cwd: webDir });
console.log(`==> 已写入 web/vendor/${tarballName}，package.json 与 lockfile 已同步`);
