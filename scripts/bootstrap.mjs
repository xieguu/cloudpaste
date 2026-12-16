// Reuse the application's migrations on a private in-memory database. Importing
// one SQL file keeps the first Worker request small, even on the D1 free plan.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { ensureDatabaseReady } from "../backend/src/db/index.js";

export function fingerprint(key) {
  return createHash("sha256").update("cloudpaste-deploy-v1\0").update(key).digest("hex");
}

export async function bootstrap(repository, key, password) {
  if (!/^[0-9]+$/.test(repository)) throw Error("无效的仓库 ID");
  if (!key || key.trim().length < 32) throw Error("ENCRYPTION_SECRET 至少 32 个字符");
  if (!password || password.trim().length < 12 || password === key) {
    throw Error("首次部署请设置独立的 INITIAL_ADMIN_PASSWORD，至少 12 个字符");
  }
  const memory = new DatabaseSync(":memory:");
  const schema = [];
  // Capture original DDL, never export SQLite-internal or FTS shadow tables.
  const db = {
    prepare(sql) {
      const stmt = memory.prepare(sql);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        run() {
          const meta = stmt.run(...values);
          if (/^\s*CREATE\s/i.test(sql)) schema.push(stmt.expandedSQL.trim().replace(/;?$/, ";"));
          return { success: true, meta };
        },
        first() { return stmt.get(...values) ?? null; },
        all() { return { results: stmt.all(...values) }; },
      };
    },
    batch(items) { return items.map(item => item.run()); },
  };
  try {
    await ensureDatabaseReady({ db, env: { INITIAL_ADMIN_PASSWORD: password } });
    const out = [...new Set(schema)];
    const literal = memory.prepare("SELECT quote(?) AS literal");
    for (const name of ["admins", "schema_migrations", "system_settings", "api_keys", "scheduled_jobs"]) {
      const rows = memory.prepare("SELECT * FROM " + name).all();
      if (!rows.length) throw Error("初始化数据缺失 " + name);
      for (const row of rows) {
        const values = Object.values(row).map(v => literal.get(v).literal);
        out.push("INSERT INTO " + name + " (" + Object.keys(row).join(",") + ") VALUES (" + values.join(",") + ");");
      }
    }
    out.push("CREATE TABLE cp_deployment (repository TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);");
    out.push("INSERT INTO cp_deployment VALUES ('" + repository + "','" + fingerprint(key) + "');");
    return out.join("\n") + "\n";
  } finally {
    memory.close();
  }
}
