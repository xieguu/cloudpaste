import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const envFile = new URL("../.env", import.meta.url);
const dbFiles = ["../sql_data/cloudpaste.db", "../backend/data/cloudpaste.db"];
if (existsSync(envFile)) {
  console.log("已有 .env，保留原有配置。");
} else if (dbFiles.some((path) => existsSync(new URL(path, import.meta.url)))) {
  console.error("发现已有数据库。请从备份恢复原 .env，避免更换密钥导致存储配置无法读取。");
  process.exitCode = 1;
} else {
  const values = [
    "ENCRYPTION_SECRET=" + randomBytes(32).toString("hex"),
    "INITIAL_ADMIN_PASSWORD=" + randomBytes(20).toString("hex"),
    "ADMIN_TOKEN_EXPIRY_DAYS=7", "TASK_WORKER_POOL_SIZE=2",
    "BIND_ADDRESS=127.0.0.1", "WEB_PORT=8080", "HOST=127.0.0.1", "",
  ];
  writeFileSync(envFile, values.join("\n"), { flag: "wx", mode: 0o600 });
  console.log("已生成本机配置 " + fileURLToPath(envFile));
  console.log("首次登录账号为 admin，密码见 .env 中的 INITIAL_ADMIN_PASSWORD。请妥善保管并在登录后改密。");
}
