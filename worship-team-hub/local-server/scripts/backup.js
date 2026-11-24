import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(process.env.DATA_DIR || "./data");
const source = path.join(dataDir, "jtnaan-auth.sqlite");
if (!fs.existsSync(source)) {
  console.error("No database exists yet. Start the server once before creating a backup.");
  process.exit(1);
}
const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(dataDir, "backups"));
fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const destination = path.join(backupDir, `jtnaan-auth-${stamp}.sqlite`);
const db = new Database(source, { readonly: true, fileMustExist: true });
try {
  await db.backup(destination);
  console.log(`Backup created: ${destination}`);
} finally {
  db.close();
}
