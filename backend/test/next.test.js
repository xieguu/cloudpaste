import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSQLiteAdapter } from "../src/adapters/SQLiteAdapter.js";
import { ensureDatabaseReady } from "../src/db/index.js";
import { createDefaultAdmin } from "../src/db/migrations/sqlite/engine/seed.js";
import { sqliteMigrations } from "../src/db/migrations/sqlite/index.js";
import { hashPassword } from "../src/utils/crypto.js";
import { hashAdminPassword, verifyAdminPassword } from "../src/security/adminPassword.js";
import app from "../src/index.js";
import pkg from "../package.json" with { type: "json" };

const secret = () => randomBytes(24).toString("hex");
async function connect(t, filename = ":memory:") {
  const db = await createSQLiteAdapter(filename);
  t.after(async () => { if (db.db) await db.db.close(); });
  return db;
}
function client(db) {
  const env = { DB: db, ENCRYPTION_SECRET: secret(), RUNTIME_ENV: "node", ADMIN_TOKEN_EXPIRY_DAYS: "2" };
  return async (path, body, token) => {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (token) headers.set("Authorization", "Bearer " + token);
    const res = await app.request("/api/" + path, {
      method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined,
    }, env);
    const json = await res.json();
    return { status: res.status, ...json };
  };
}

test("salted admin passwords are distinct and legacy SHA-256 accounts still work", async () => {
  const password = secret();
  const digest = await hashAdminPassword(password);
  assert.notEqual(digest, await hashAdminPassword(password));
  assert.equal(await verifyAdminPassword(password, digest), true);
  assert.equal(await verifyAdminPassword(password, await hashPassword(password)), true);
  assert.equal(await verifyAdminPassword("test", digest), false);
  assert.equal(await verifyAdminPassword(password, password), false);
  assert.equal(await verifyAdminPassword(password, digest + "$unexpected"), false);
});

test("empty database refuses default credentials and can be initialized on retry", async (t) => {
  const db = await connect(t);
  await assert.rejects(ensureDatabaseReady({ db }), /INITIAL_ADMIN_PASSWORD/);
  await assert.rejects(ensureDatabaseReady({ db, env: { INITIAL_ADMIN_PASSWORD: "short" } }), /INITIAL_ADMIN_PASSWORD/);
  await ensureDatabaseReady({ db, env: { INITIAL_ADMIN_PASSWORD: secret() } });
  const result = await db.prepare("SELECT count(*) AS total FROM admins").first();
  assert.equal(result.total, 1);
  assert.equal((await db.prepare("SELECT count(*) AS total FROM schema_migrations").first()).total, sqliteMigrations.length);
});

test("an up-to-date installation reads migration IDs once and keeps a renamed admin", async (t) => {
  const db = await connect(t);
  const password = secret();
  await ensureDatabaseReady({ db, env: { INITIAL_ADMIN_PASSWORD: password } });
  await db.prepare("UPDATE admins SET username = 'owner'").run();
  await createDefaultAdmin(db, { INITIAL_ADMIN_PASSWORD: secret() });
  const arr = (await db.prepare("SELECT username, password FROM admins").all()).results;
  assert.deepEqual(arr.map(x => x.username), ["owner"]);
  assert.ok(await verifyAdminPassword(password, arr[0].password));
  let reads = 0;
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => { if (/^\s*SELECT.*FROM schema_migrations/i.test(sql)) reads++; return prepare(sql); };
  await ensureDatabaseReady({ db });
  assert.equal(reads, 1);
});

test("login, version, paste visibility, password change, token invalidation and disk restart", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "cloudpaste-next-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const filename = join(folder, "next.db");
  const db = await createSQLiteAdapter(filename);
  const password = secret();
  const newPassword = secret();
  const username = "admin";
  try {
    await ensureDatabaseReady({ db, env: { INITIAL_ADMIN_PASSWORD: password } });
    const request = client(db);
    assert.equal((await request("health")).data.status, "ok");
    const version = (await request("version")).data;
    assert.equal(version.version, pkg.version);
    assert.equal(version.storage, "SQLite");
    const session = (await request("admin/login", { username, password })).data;
    assert.ok(session.token);
    assert.ok(Math.abs(Date.parse(session.expiresAt) - Date.now() - 2*86400000) < 10000);
    assert.equal((await request("test/admin-token", null, session.token)).success, true);
    const content = "CloudPaste Next\n中文分享";
    const access = secret();
    const created = await request("paste", { content, slug: "hello-next", is_public: true, password: access }, session.token);
    assert.equal(created.data?.slug, "hello-next");
    assert.ok(!(await request("paste/hello-next")).data?.content);
    assert.equal((await request("paste/hello-next", { password: access })).data.content, content);
    assert.equal((await request("admin/change-password", { currentPassword: password, newPassword }, session.token)).success, true);
    assert.equal((await request("test/admin-token", null, session.token)).success, false);
  } finally {
    await db.db.close();
  }
  const reopened = await createSQLiteAdapter(filename);
  try {
    await ensureDatabaseReady({ db: reopened });
    assert.ok((await client(reopened)("admin/login", { username, password: newPassword })).data?.token);
    assert.equal((await reopened.prepare("SELECT count(*) AS total FROM pastes").first()).total, 1);
  } finally {
    await reopened.db.close();
  }
});
