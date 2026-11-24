import Database from "better-sqlite3";
import argon2 from "argon2";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const dataDir = path.resolve(process.env.DATA_DIR || "./data");
const dbPath = path.join(dataDir, "jtnaan-auth.sqlite");
if (!fs.existsSync(dbPath)) { console.error("Database not found. Start the service once, then run this command."); process.exit(1); }
const db = new Database(dbPath);
const count = db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE role='super_admin'").get().n;
if (count) { console.error("A Super Admin already exists. Bootstrap is disabled."); process.exit(1); }
const rl = readline.createInterface({ input, output });
try {
  const username = (await rl.question("Initial Super Admin username: ")).trim();
  if (!/^[A-Za-z0-9_@.-]{3,32}$/.test(username)) throw new Error("Invalid username format.");
  const nickname = (await rl.question("Display nickname [Admin]: ")).trim() || "Admin";
  const password = await rl.question("Set a strong initial password (min 12 characters): ");
  if (password.length < 12 || password.length > 128) throw new Error("Password must be 12–128 characters.");
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  db.prepare("INSERT INTO accounts(id,username,username_normalized,nickname,role,status,password_hash,permissions_json,created_at) VALUES(?,?,?,?,'super_admin','active',?,'[]',?)").run(crypto.randomUUID(), username, username.toLowerCase(), nickname, hash, new Date().toISOString());
  console.log("Initial Super Admin created. Store the credentials securely.");
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { rl.close(); db.close(); }
