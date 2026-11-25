import pg from "pg";

const { Client } = pg;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const sourceUrl = process.env.SUPABASE_DB_URL;
const databaseName = "jtnaan-worship-staging";
if (!accountId || !apiToken || !sourceUrl) throw new Error("Required migration secrets are not configured.");

const apiHeaders = { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" };
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...apiHeaders, ...(options.headers || {}) } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false || (Array.isArray(payload.result) && payload.result.some(x => x.success === false))) {
    const message = (payload.errors || []).map(x => x.message).join("; ") || ("Cloudflare API failed: HTTP " + response.status);
    throw new Error(message);
  }
  return payload;
}
const accountUrl = "https://api.cloudflare.com/client/v4/accounts/" + accountId;
const databases = await api(accountUrl + "/d1/database");
const database = (databases.result || []).find(x => x.name === databaseName);
if (!database?.uuid) throw new Error("Staging D1 database was not found.");
const queryUrl = accountUrl + "/d1/database/" + database.uuid + "/query";
async function d1(sql, params = []) {
  return api(queryUrl, { method: "POST", body: JSON.stringify({ sql, params }) });
}
const source = new Client({ connectionString: sourceUrl, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 20000, query_timeout: 120000 });
await source.connect();

const publicTables = [
  "church_records",
  "patch_1_1_backup_worship_playlist_songs",
  "patch_1_1_backup_worship_playlists",
  "worship_accounts",
  "worship_app_settings",
  "worship_auth_settings",
  "worship_live_sessions",
  "worship_live_state",
  "worship_password_reset_audit",
  "worship_playlist_name_options",
  "worship_playlist_songs",
  "worship_playlists",
  "worship_presentation_assets",
  "worship_service_flow",
  "worship_songs"
];
const authColumns = [
  "instance_id","id","aud","role","email","encrypted_password","email_confirmed_at","invited_at",
  "confirmation_token","confirmation_sent_at","recovery_token","recovery_sent_at","email_change_token_new",
  "email_change","email_change_sent_at","last_sign_in_at","raw_app_meta_data","raw_user_meta_data",
  "is_super_admin","created_at","updated_at","phone","phone_confirmed_at","phone_change","phone_change_token",
  "phone_change_sent_at","confirmed_at","email_change_token_current","email_change_confirm_status","banned_until",
  "reauthentication_token","reauthentication_sent_at","is_sso_user","deleted_at","is_anonymous"
];
const authSelect = [
  "SELECT instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,invited_at,",
  "NULL::varchar AS confirmation_token,NULL::timestamptz AS confirmation_sent_at,",
  "NULL::varchar AS recovery_token,NULL::timestamptz AS recovery_sent_at,",
  "NULL::varchar AS email_change_token_new,NULL::varchar AS email_change,NULL::timestamptz AS email_change_sent_at,",
  "last_sign_in_at,raw_app_meta_data,raw_user_meta_data,is_super_admin,created_at,updated_at,",
  "phone,phone_confirmed_at,NULL::text AS phone_change,NULL::varchar AS phone_change_token,",
  "NULL::timestamptz AS phone_change_sent_at,confirmed_at,NULL::varchar AS email_change_token_current,",
  "email_change_confirm_status,banned_until,NULL::varchar AS reauthentication_token,",
  "NULL::timestamptz AS reauthentication_sent_at,is_sso_user,deleted_at,is_anonymous FROM auth.users"
].join("\n");

function normalize(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return JSON.stringify(value);
  if (value && typeof value === "object" && !Buffer.isBuffer(value)) return JSON.stringify(value);
  return value;
}
function jsonPath(column) { return "json_extract(value, '$.\"" + column + "\"')"; }
async function insertRows(table, rows, columns) {
  if (!rows.length) return;
  const quoted = columns.map(c => "\"" + c + "\"").join(",");
  const selected = columns.map(jsonPath).join(",");
  const sql = "INSERT OR REPLACE INTO \"" + table + "\" (" + quoted + ") SELECT " + selected + " FROM json_each(?)";
  for (let i = 0; i < rows.length; i += 30) {
    const batch = rows.slice(i, i + 30).map(row => {
      const out = {};
      for (const column of columns) out[column] = normalize(row[column] ?? null);
      return out;
    });
    await d1(sql, [JSON.stringify(batch)]);
  }
}
async function targetCount(table) {
  const result = await d1("SELECT COUNT(*) AS count FROM \"" + table + "\"");
  const first = result.result?.[0]?.results?.[0] || {};
  return Number(first.count ?? first.COUNT ?? 0);
}

try {
  await d1("CREATE TABLE IF NOT EXISTS migration_storage_manifest (bucket_id TEXT NOT NULL, object_name TEXT NOT NULL, size_bytes INTEGER NOT NULL DEFAULT 0, mime_type TEXT, etag TEXT, last_modified TEXT, transferred INTEGER NOT NULL DEFAULT 0, checksum TEXT, PRIMARY KEY(bucket_id,object_name))");

  // Staging-only reset: clear partial prior imports without touching Supabase or production.
  const resetTables = [...publicTables, "auth_users", "auth_refresh_sessions", "realtime_broadcasts", "realtime_presence", "migration_storage_manifest"];
  for (const table of resetTables) await d1("DELETE FROM \"" + table + "\"");

  const audit = [];
  for (const table of publicTables) {
    const result = await source.query("SELECT * FROM public.\"" + table + "\"");
    const columns = result.fields.map(field => field.name);
    await insertRows(table, result.rows, columns);
    const target = await targetCount(table);
    if (target !== result.rows.length) throw new Error("Row-count mismatch for " + table + ": source " + result.rows.length + ", staging " + target);
    audit.push({ table, source: result.rows.length, staging: target });
    console.log("Verified " + table + ": " + target + " rows");
  }

  const users = await source.query(authSelect);
  await insertRows("auth_users", users.rows, authColumns);
  const authTarget = await targetCount("auth_users");
  if (authTarget !== users.rows.length) throw new Error("Auth row-count mismatch: source " + users.rows.length + ", staging " + authTarget);
  audit.push({ table: "auth_users", source: users.rows.length, staging: authTarget });
  console.log("Verified auth_users: " + authTarget + " rows (password hashes copied privately; never logged)");

  const objects = await source.query([
    "SELECT bucket_id,name,COALESCE((metadata->>'size')::bigint,0) AS size_bytes,",
    "metadata->>'mimetype' AS mime_type,trim(both '\"' from metadata->>'eTag') AS etag,",
    "(metadata->>'lastModified')::timestamptz AS last_modified",
    "FROM storage.objects WHERE bucket_id IN ('worship-backdrops','church-branding') ORDER BY bucket_id,name"
  ].join("\n"));
  const manifestRows = objects.rows.map(o => ({
    bucket_id:o.bucket_id, object_name:o.name, size_bytes:Number(o.size_bytes)||0,
    mime_type:o.mime_type||null, etag:o.etag||null,
    last_modified:o.last_modified instanceof Date?o.last_modified.toISOString():o.last_modified,
    transferred:0, checksum:null
  }));
  const manifestColumns = ["bucket_id","object_name","size_bytes","mime_type","etag","last_modified","transferred","checksum"];
  await insertRows("migration_storage_manifest", manifestRows, manifestColumns);
  const manifestCount = await targetCount("migration_storage_manifest");
  if (manifestCount !== objects.rows.length) throw new Error("Storage manifest mismatch: source " + objects.rows.length + ", staging " + manifestCount);
  audit.push({ table: "storage.objects manifest", source: objects.rows.length, staging: manifestCount });
  console.log("Verified storage manifest: " + manifestCount + " objects; bytes still require a separate media transfer");

  const total = audit.reduce((n,x) => n + x.source, 0);
  console.log(JSON.stringify({
    status:"staging_import_verified",
    tables:audit.length,
    rows:total,
    storage_objects:manifestCount,
    media_bytes:objects.rows.reduce((n,x) => n + Number(x.size_bytes||0), 0)
  }));
} finally {
  await source.end();
}
