import { readFile, writeFile } from "node:fs/promises";

const read = async name => JSON.parse(await readFile(`backup/${name}.json`, "utf8"));
const [records, admins, tokens, users, registrations] = await Promise.all([
  read("church-records"), read("admin-accounts"), read("bootstrap-tokens"),
  read("auth-users"), read("registrations")
]);
for (const [name, value] of Object.entries({records, admins, tokens, users, registrations})) {
  if (!Array.isArray(value)) throw new Error(`Invalid export: ${name} is not an array`);
}
const userIds = new Set(users.map(u => String(u.id)));
for (const a of admins) {
  if (a.auth_user_id && !userIds.has(String(a.auth_user_id))) {
    throw new Error("An administrator references an Auth user absent from the export. Import stopped.");
  }
}
const unique = (items, key, label) => {
  const seen = new Set();
  for (const item of items) {
    const value = String(item[key] ?? "");
    if (!value || seen.has(value)) throw new Error(`Invalid or duplicate ${label} key`);
    seen.add(value);
  }
};
unique(records.map(r => ({...r, key: String(r.collection)+"::"+String(r.id)})), "key", "church record");
unique(admins, "admin_id", "admin account");
unique(tokens, "token_hash", "bootstrap token");
unique(users, "id", "auth user");
unique(registrations, "id", "registration");

const q = value => value === null || value === undefined ? "NULL" :
  "'" + String(value).replace(/'/g, "''") + "'";
const json = value => q(JSON.stringify(value ?? {}));
const statements = [];
for (const r of records) {
  if (!r.collection || !r.id) throw new Error("A church record is missing its collection or id.");
  statements.push(`INSERT INTO church_records(collection,id,data,updated_at) VALUES(${q(r.collection)},${q(r.id)},${json(r.data)},${q(r.updated_at)}) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at;`);
}
for (const u of users) {
  statements.push(`INSERT OR REPLACE INTO auth_users(id,email,encrypted_password,email_confirmed_at,last_sign_in_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,deleted_at) VALUES(${q(u.id)},${q(u.email)},${q(u.encrypted_password)},${q(u.email_confirmed_at)},${q(u.last_sign_in_at)},${json(u.raw_app_meta_data)},${json(u.raw_user_meta_data)},${q(u.created_at)},${q(u.updated_at)},NULL);`);
}
for (const a of admins) {
  statements.push(`INSERT OR REPLACE INTO admin_accounts(admin_id,username,login_email,display_name,is_owner,permissions,auth_user_id,activated_at,created_at) VALUES(${q(a.admin_id)},${q(a.username)},${q(a.login_email)},${q(a.display_name)},${a.is_owner ? 1 : 0},${json(a.permissions)},${q(a.auth_user_id)},${q(a.activated_at)},${q(a.created_at)});`);
}
for (const t of tokens) {
  statements.push(`INSERT OR REPLACE INTO admin_bootstrap_tokens(token_hash,admin_id,expires_at,consumed_at,created_at) VALUES(${q(t.token_hash)},${q(t.admin_id)},${q(t.expires_at)},${q(t.consumed_at)},${q(t.created_at)});`);
}
for (const r of registrations) {
  statements.push(`INSERT OR REPLACE INTO registrations(id,full_name,age,church,ministry,phone,location,notification_opt_in,status,created_at) VALUES(${q(r.id)},${q(r.full_name)},${Number(r.age)||0},${q(r.church)},${q(r.ministry)},${q(r.phone)},${q(r.location)},${r.notification_opt_in ? 1 : 0},${q(r.status)},${q(r.created_at)});`);
}
const meta = {
  source_project_ref: "sbrnofctchqotcjteqxr",
  imported_at: new Date().toISOString(),
  church_records: records.length,
  admin_accounts: admins.length,
  admin_bootstrap_tokens: tokens.length,
  auth_users: users.length,
  registrations: registrations.length,
  migration_version: "1"
};
for (const [key, value] of Object.entries(meta)) {
  statements.push(`INSERT OR REPLACE INTO migration_metadata(key,value,updated_at) VALUES(${q(key)},${q(String(value))},CURRENT_TIMESTAMP);`);
}
await writeFile("backup/d1-import.sql", statements.join("\n") + "\n", { mode: 0o600 });
await writeFile("backup/migration-counts.json", JSON.stringify({
  church_records: records.length, admin_accounts: admins.length,
  admin_bootstrap_tokens: tokens.length, auth_users: users.length,
  registrations: registrations.length
}, null, 2) + "\n", { mode: 0o600 });
console.log("Validated export counts:", JSON.stringify({church_records:records.length,admin_accounts:admins.length,admin_bootstrap_tokens:tokens.length,auth_users:users.length,registrations:registrations.length}));\nconsole.log("Generated D1 import SQL. Record contents and credential hashes were not printed.");
