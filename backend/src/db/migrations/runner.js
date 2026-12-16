// Modified for this independent distribution. See NOTICE and CHANGELOG.md.
/**
 * 轻量迁移运行器（Node + Workers 通用）
 *
 */

const MIGRATIONS_TABLE = "schema_migrations";

/**
 * 确保迁移记录表存在（SQLite/D1 语法）
 * @param {any} db
 */
export async function ensureSchemaMigrationsTable(db) {
  await db
    .prepare(
      `
      CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `
    )
    .run();
}

/**
 * 读取已应用迁移 ID 集合
 * @param {any} db
 * @returns {Promise<Set<string>>}
 */
export async function getAppliedMigrationIds(db) {
  const resp = await db.prepare(`SELECT id FROM ${MIGRATIONS_TABLE}`).all();
  const rows = resp?.results || [];
  return new Set(rows.map((r) => r.id).filter(Boolean));
}

function nowIso() {
  return new Date().toISOString();
}

function assertUniqueMigrationIds(migrations) {
  const seen = new Set();
  for (const m of migrations) {
    if (!m?.id) {
      throw new Error("migration: 缺少 id");
    }
    if (seen.has(m.id)) {
      throw new Error(`migration: 重复的 id: ${m.id}`);
    }
    seen.add(m.id);
  }
}

/**
 * 应用迁移列表
 * @param {{ db:any, dialect:any, env:any, providerName:string }} runtime
 * @param {Array<{ id:string, up:(ctx:any)=>Promise<void|boolean> }>} migrations
 */
export async function applyMigrations(runtime, migrations) {
  const { db, dialect } = runtime;
  const list = Array.isArray(migrations) ? migrations : [];

  assertUniqueMigrationIds(list);
  await ensureSchemaMigrationsTable(db);

  const insertSql =
    typeof dialect?.buildInsertIgnoreSql === "function"
      ? dialect.buildInsertIgnoreSql({
          table: MIGRATIONS_TABLE,
          columns: ["id", "applied_at"],
        })
      : `INSERT OR IGNORE INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, ?)`;

  // 已完成迁移的数据库只需一次读取。遇到缺失的版本时重新确认，
  // 以兼容其它实例刚写入的记录和 adopt 批量标记的版本。
  const applied = await getAppliedMigrationIds(db);
  for (const migration of list) {
    if (applied.has(migration.id)) continue;
    const row = await db.prepare(`SELECT 1 AS ok FROM ${MIGRATIONS_TABLE} WHERE id = ?`).bind(migration.id).first();
    if (row) continue;

    const result = await migration.up(runtime);
    const status = result === false ? "skipped" : "applied";
    console.log(`[db:migrations迁移表] ${status}: ${migration.id}`);

    // 记录迁移已应用（并发场景下允许重复写入被忽略）
    await db.prepare(insertSql).bind(migration.id, nowIso()).run();
    if (migration.marksOtherVersions) {
      for (const id of await getAppliedMigrationIds(db)) applied.add(id);
    }
  }
}

export default {
  applyMigrations,
  ensureSchemaMigrationsTable,
  getAppliedMigrationIds,
};
