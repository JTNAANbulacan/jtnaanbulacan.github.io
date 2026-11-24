import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import Database from "better-sqlite3";
import argon2 from "argon2";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, "../data"));
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "jtnaan-auth.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(\`
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_normalized TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','super_admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  last_sign_in_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account_id_idx ON sessions(account_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
\`);

const permissionAllowlist = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "permissions.json"), "utf8")));

const app = express();
app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
app.use(express.json({ limit: "32kb" }));
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || "http://localhost:8787").split(",").map(x => x.trim()).filter(Boolean));
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: "Origin not allowed." });
  if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method) && origin && req.get("sec-fetch-site") === "cross-site") {
    return res.status(403).json({ error: "Cross-site request blocked." });
  }
  next();
});

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many attempts. Please try again later." } });
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false });
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const cookieName = "jtnaan_session";
const sessionDays = Math.max(1, Math.min(30, Number(process.env.SESSION_DAYS || 14)));
const secureCookie = process.env.COOKIE_SECURE === "true";
const cookieBase = "Path=/; HttpOnly; SameSite=Strict" + (secureCookie ? "; Secure" : "");
const hashToken = token => crypto.createHash("sha256").update(token).digest("hex");
const parseCookies = header => Object.fromEntries((header || "").split(";").map(v => v.trim()).filter(Boolean).map(v => {
  const i = v.indexOf("="); return [v.slice(0, i), decodeURIComponent(v.slice(i + 1))];
}));
const publicAccount = row => ({
  id: row.id, username: row.username, nickname: row.nickname, role: row.role,
  status: row.status, permissions: JSON.parse(row.permissions_json),
  must_change_password: Boolean(row.must_change_password),
  created_at: row.created_at, last_sign_in_at: row.last_sign_in_at
});
const findSession = req => {
  const token = parseCookies(req.headers.cookie)[cookieName];
  if (!token) return null;
  const row = db.prepare("SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>? AND a.status='active'").get(hashToken(token), now());
  return row || null;
};
const requireAuth = (req, res, next) => {
  const account = findSession(req);
  if (!account) return res.status(401).json({ error: "Please sign in." });
  req.account = account; next();
};
const requireAdmin = (req, res, next) => {
  if (req.account.role !== "super_admin") return res.status(403).json({ error: "Super Admin access required." });
  next();
};
function issueSession(res, account) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + sessionDays * 86400000).toISOString();
  db.prepare("INSERT INTO sessions(token_hash,account_id,expires_at,created_at) VALUES(?,?,?,?)").run(hashToken(token), account.id, expires, now());
  res.setHeader("Set-Cookie", cookieName + "=" + encodeURIComponent(token) + "; " + cookieBase + "; Max-Age=" + (sessionDays * 86400));
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "jtnaan-local-auth", version: "0.1.0" }));

app.post("/api/auth/register", registerLimiter, async (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const nickname = String(req.body?.nickname || "").trim().slice(0, 60);
  if (!/^[A-Za-z0-9_@.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3–32 characters: letters, numbers, dot, underscore or hyphen." });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: "Password must be 8–128 characters." });
  const normalized = username.toLowerCase();
  if (db.prepare("SELECT 1 FROM accounts WHERE username_normalized=?").get(normalized)) return res.status(409).json({ error: "That username is already registered." });
  const account = { id: id(), username, normalized, nickname, hash: await argon2.hash(password, { type: argon2.argon2id }), created: now() };
  try {
    db.prepare("INSERT INTO accounts(id,username,username_normalized,nickname,role,status,password_hash,permissions_json,created_at) VALUES(?,?,?,?,'member','active',?,'[]',?)").run(account.id, account.username, account.normalized, account.nickname, account.hash, account.created);
  } catch (e) { if (String(e.code).startsWith("SQLITE_CONSTRAINT")) return res.status(409).json({ error: "That username is already registered." }); throw e; }
  const saved = db.prepare("SELECT * FROM accounts WHERE id=?").get(account.id);
  issueSession(res, saved);
  res.status(201).json({ account: publicAccount(saved) });
});

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const account = db.prepare("SELECT * FROM accounts WHERE username_normalized=?").get(username);
  const valid = account && account.status === "active" && await argon2.verify(account.password_hash, password).catch(() => false);
  if (!valid) return res.status(401).json({ error: "Invalid username or password." });
  db.prepare("UPDATE accounts SET last_sign_in_at=? WHERE id=?").run(now(), account.id);
  issueSession(res, account);
  res.json({ account: publicAccount(db.prepare("SELECT * FROM accounts WHERE id=?").get(account.id)) });
});

app.get("/api/auth/me", requireAuth, (req, res) => res.json({ account: publicAccount(req.account) }));
app.post("/api/auth/logout", (req, res) => {
  const token = parseCookies(req.headers.cookie)[cookieName];
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hashToken(token));
  res.setHeader("Set-Cookie", cookieName + "=; " + cookieBase + "; Max-Age=0");
  res.json({ ok: true });
});
app.post("/api/auth/change-password", requireAuth, async (req, res) => {
  const oldPassword = String(req.body?.current_password || "");
  const newPassword = String(req.body?.new_password || "");
  if (newPassword.length < 8 || newPassword.length > 128) return res.status(400).json({ error: "New password must be 8–128 characters." });
  if (!await argon2.verify(req.account.password_hash, oldPassword).catch(() => false)) return res.status(401).json({ error: "Current password is incorrect." });
  const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
  db.prepare("UPDATE accounts SET password_hash=?,must_change_password=0 WHERE id=?").run(passwordHash, req.account.id);
  db.prepare("DELETE FROM sessions WHERE account_id=?").run(req.account.id);
  const updated = db.prepare("SELECT * FROM accounts WHERE id=?").get(req.account.id);
  issueSession(res, updated);
  res.json({ account: publicAccount(updated) });
});

app.get("/api/admin/accounts", requireAuth, requireAdmin, (_req, res) => {
  const rows = db.prepare("SELECT * FROM accounts ORDER BY last_sign_in_at DESC, created_at DESC").all();
  res.json({ accounts: rows.map(publicAccount) });
});
app.patch("/api/admin/accounts/:id", requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare("SELECT * FROM accounts WHERE id=?").get(req.params.id);
  if (!target) return res.status(404).json({ error: "Account not found." });
  if (target.role === "super_admin") return res.status(403).json({ error: "Protected Super Admin accounts cannot be edited here." });
  const nickname = req.body?.nickname === undefined ? target.nickname : String(req.body.nickname).trim().slice(0, 60);
  const status = req.body?.status === undefined ? target.status : req.body.status;
  const permissions = req.body?.permissions === undefined ? JSON.parse(target.permissions_json) : req.body.permissions;
  if (!["active", "disabled"].includes(status)) return res.status(400).json({ error: "Invalid account status." });
  if (!Array.isArray(permissions) || permissions.length > 200 || permissions.some(p => typeof p !== "string" || p.length > 100 || !permissionAllowlist.has(p))) return res.status(400).json({ error: "Invalid permissions list." });
  db.prepare("UPDATE accounts SET nickname=?,status=?,permissions_json=? WHERE id=?").run(nickname, status, JSON.stringify([...new Set(permissions)]), target.id);
  if (status === "disabled") db.prepare("DELETE FROM sessions WHERE account_id=?").run(target.id);
  res.json({ account: publicAccount(db.prepare("SELECT * FROM accounts WHERE id=?").get(target.id)) });
});

app.use((err, _req, res, _next) => {
  console.error("Request failed:", err?.message || "unknown error");
  res.status(500).json({ error: "An internal error occurred." });
});
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8787);
app.listen(port, host, () => console.log("JTNAAN local auth listening on http://" + host + ":" + port));
