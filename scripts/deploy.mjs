// Run from backend/ with Node 24 and --import tsx. No network writes in --check.
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { bootstrap, fingerprint } from "./bootstrap.mjs";

const check = process.argv[2] === "--check";
if (!check && process.argv[2] !== "--publish") throw Error("请指定 --check 或 --publish");
process.chdir(fileURLToPath(new URL("../backend/", import.meta.url)));
const env = process.env;
const repo = check ? "123456789" : env.GITHUB_REPOSITORY_ID;
const account = env.CLOUDFLARE_ACCOUNT_ID?.trim();
const token = env.CLOUDFLARE_API_TOKEN?.trim();
const key = check ? randomBytes(32).toString("hex") : env.ENCRYPTION_SECRET;
const password = check ? randomBytes(20).toString("hex") : env.INITIAL_ADMIN_PASSWORD;
if (!/^[1-9][0-9]{0,19}$/.test(repo)) throw Error("缺少 GitHub 仓库 ID");
if (!check && (!/^[a-f0-9]{32}$/i.test(account) || !token)) {
  throw Error("请检查 CLOUDFLARE_ACCOUNT_ID 和 CLOUDFLARE_API_TOKEN");
}
if (!key || key.trim().length < 32 || key.trim() !== key || key === token) {
  throw Error("请设置独立、固定的 ENCRYPTION_SECRET，至少 32 个字符");
}
if (!check && password && (password === token || password === key)) throw Error("请为管理员单独设置密码");

const name = "cloudpaste-" + repo;
const database = name + "-db";
const cli = "node_modules/wrangler/wrangler-dist/cli.js";
const cfEnv = { ...env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };
delete cfEnv.INITIAL_ADMIN_PASSWORD;
delete cfEnv.ENCRYPTION_SECRET;
if (check) {
  for (const k in cfEnv) if (/^(CF_|CLOUDFLARE_)/.test(k)) delete cfEnv[k];
} else {
  cfEnv.CLOUDFLARE_ACCOUNT_ID = account;
  cfEnv.CLOUDFLARE_API_TOKEN = token;
}
const scratch = mkdtempSync(join(tmpdir(), "cloudpaste-"));
const config = "wrangler." + randomBytes(10).toString("hex") + ".generated.toml";
const secrets = join(scratch, "secrets.json");

async function api(path, body) {
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(45000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const obj = await response.json().catch(() => ({}));
  if (!response.ok || !obj.success) {
    const tip = path === "/workers/subdomain" ? "请先开通 workers.dev 并核对 Worker 权限" : "请检查账号和 D1 编辑权限";
    throw Error(tip + "。Cloudflare HTTP " + response.status + " / " + (obj.errors?.[0]?.code ?? "unknown"));
  }
  return obj.result;
}

async function query(id, sql) {
  const [result] = await api("/d1/database/" + id + "/query", { sql });
  if (!result?.success || !Array.isArray(result.results)) throw Error("D1 查询失败，已停止");
  return result.results;
}

async function findDatabase() {
  const list = await api("/d1/database?name=" + database);
  const existing = list.find(row => row.name === database);
  if (!existing && (!password || password.trim().length < 12)) {
    throw Error("首次部署需要 INITIAL_ADMIN_PASSWORD，至少 12 个字符");
  }
  const db = existing ?? await api("/d1/database", { name: database });
  if (db.name !== database || !/^[a-f0-9-]{36}$/i.test(db.uuid)) throw Error("D1 资源不匹配");
  const tables = await query(db.uuid, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'");
  if (tables.length === 0) return { id: db.uuid, fresh: true };
  if (!tables.some(t => t.name === "cp_deployment")) throw Error("同名 D1 已有其他数据，未执行初始化");
  const [current] = await query(db.uuid, "SELECT repository, fingerprint FROM cp_deployment LIMIT 1");
  if (current?.repository !== repo || current.fingerprint !== fingerprint(key)) {
    throw Error("D1 属于另一项目或加密密钥已改变，请恢复原 ENCRYPTION_SECRET");
  }
  console.log("保留原有数据库和管理员账户。");
  return { id: db.uuid, fresh: false };
}

function run(...args) {
  execFileSync(process.execPath, [cli, ...args, "--config", config], {
    stdio: args[0] === "d1" ? ["ignore", "ignore", "inherit"] : "inherit", env: cfEnv, timeout: 12 * 60_000,
  });
}

async function health(origin, local) {
  const expires = Date.now() + (local ? 60000 : 120000);
  while (Date.now() < expires) {
    try {
      const res = await fetch(origin + "/api/health", { redirect: "error", signal: AbortSignal.timeout(8000) });
      if (res.ok && (await res.json()).data?.status === "ok") return;
    } catch { /* Wait for startup or DNS propagation. */ }
    await pause(local ? 750 : 4000);
  }
  throw Error("请检查 Worker 日志和网络。未收到有效的健康检查响应 " + origin + "/api/health");
}

async function smoke() {
  const port = 18187;
  const origin = "http://127.0.0.1:" + port;
  const worker = spawn(process.execPath, [cli, "dev", "--local", "--ip", "127.0.0.1",
    "--port", String(port), "--inspector-port", "19381", "--config", config, "--persist-to", scratch, "--var", "ENCRYPTION_SECRET:" + key],
    { stdio: ["ignore","inherit","inherit"], env: cfEnv });
  try {
    await Promise.race([health(origin, true), new Promise((_, reject) => worker.once("exit", () => reject(Error("本地 Worker 已退出"))))]);
    const page = await fetch(origin + "/admin/login", { headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" } });
    assert.ok(page.ok && (await page.text()).includes('id="app"'), "管理页面未返回前端");
    const post = async (path, data, auth) => {
      const headers = { "Content-Type": "application/json" };
      if (auth) headers.Authorization = "Bearer " + auth;
      const r = await fetch(origin + path, { method: "POST", body: JSON.stringify(data), headers });
      assert.ok(r.ok, path + " 返回 " + r.status);
      return (await r.json()).data;
    };
    const login = await post("/api/admin/login", { username: "admin", password });
    assert.ok(login?.token, "管理员登录失败");
    const content = "# CloudPaste\n本机测试";
    await post("/api/paste", { slug: "cp-check", content, is_public: true }, login.token);
    const paste = await fetch(origin + "/api/paste/cp-check");
    assert.equal((await paste.json()).data.content, content);
    const dav = await fetch(origin + "/dav/", { method: "OPTIONS" });
    assert.ok(dav.ok && dav.headers.get("dav"), "WebDAV 路由未生效");
    console.log("本地通过：页面、D1、登录、文本分享与 WebDAV 服务发现。");
  } finally {
    worker.kill("SIGTERM");
  }
}

async function deploy() {
  const sub = check ? "local" : (await api("/workers/subdomain")).subdomain;
  if (typeof sub !== "string" || !/^[a-z0-9-]+$/.test(sub)) throw Error("请先在 Workers & Pages 开通 workers.dev");
  const db = check ? { id: "12345678-1234-4321-9123-123456789abc", fresh: true } : await findDatabase();
  const template = readFileSync("wrangler.toml", "utf8").replaceAll("cloudpaste-local", name);
  const text = template.replace('database_name = "' + database + '"', 'database_name = "' + database + '"\ndatabase_id = "' + db.id + '"');
  if (text === template) throw Error("请检查 wrangler.toml 中的 D1 配置");
  writeFileSync(config, text, { flag: "wx" });
  writeFileSync(secrets, JSON.stringify({ ENCRYPTION_SECRET: key }), { mode: 0o600, flag: "wx" });
  if (db.fresh) {
    const file = join(scratch, "initial.sql");
    const sql = await bootstrap(repo, key, password);
    writeFileSync(file, sql, { mode: 0o600, flag: "wx" });
    run("d1", "execute", "DB", ...(check ? ["--local", "--persist-to", scratch] : ["--remote"]), "--file", file, "--yes");
  }
  run("deploy", "--secrets-file", secrets, ...(check ? ["--dry-run"] : []));
  if (check) return smoke();
  const origin = "https://" + name + "." + sub + ".workers.dev";
  console.log("CloudPaste " + origin);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY,
    "### CloudPaste\n\n[打开网站](" + origin + ") · [管理员登录](" + origin + "/admin/login) · [健康检查](" + origin + "/api/health)\n\n");
  await health(origin, false);
  console.log("在线健康检查通过。");
}
try { await deploy(); }
finally {
  rmSync(config, { force: true });
  rmSync(scratch, { recursive: true, force: true });
}
