import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { MIGRATION_UPLOAD_PAGE } from "./upload-page";

interface R2Bucket {
  put(key:string,value:ReadableStream|null|ArrayBuffer|ArrayBufferView|string,options?:Record<string,unknown>):Promise<unknown>;
  get(key:string,options?:{range?:{offset?:number;length?:number;suffix?:number}}):Promise<{body:ReadableStream;size:number;range?:{offset:number;length:number};httpMetadata?:Record<string,string>}|null>;
  delete(keys:string|string[]):Promise<void>;
  list(options?:Record<string,unknown>):Promise<{objects:Array<{key:string;size:number;uploaded:Date;customMetadata?:Record<string,string>;httpMetadata?:Record<string,string>}>;truncated:boolean;cursor?:string}>;
}
interface AssetsBinding { fetch(request:Request):Promise<Response>; }
interface Env {
  DB: D1Database;
  ASSETS?: AssetsBinding;
  R2?: R2Bucket;
  JWT_SECRET: string;
  ALLOWED_ORIGIN?: string;
}
type Account = {
  user_id: string; username: string; username_key: string; role: string; status: string;
  sections: string; nickname: string | null; created_at: string; last_sign_in_at: string | null;
};
type AuthRow = Account & {
  encrypted_password: string; raw_app_meta_data: string; raw_user_meta_data: string;
};
const ALLOWED = new Set<string>([
  "hub_live_session",
  "hub_song_library",
  "hub_add_song",
  "hub_lyrics_display",
  "hub_setlist",
  "hub_chords_view",
  "hub_instrument_tuner",
  "hub_countdown_timer",
  "hub_background_layout",
  "hub_settings_customization",
  "presenter_song_presentation",
  "presenter_presentation_controls",
  "presenter_service_order",
  "presenter_service_flow",
  "presenter_song_library",
  "presenter_scripture_text",
  "presenter_background_media",
  "presenter_countdown",
  "presenter_stage_display",
  "presenter_pad_player",
  "presenter_metronome",
  "presenter_branding",
  "presenter_background_presets",
  "presenter_scripture_translations",
  "presenter_document_management",
  "presenter_background_layout",
  "presenter_settings_customization",
  "presenter_add_service_date",
  "presenter_edit_service_date",
  "presenter_delete_service_date",
  "presenter_add_service_songs",
  "presenter_remove_service_songs",
  "presenter_arrange_service_songs",
  "presenter_add_service_flow",
  "presenter_add_custom_service_flow",
  "presenter_edit_service_flow",
  "presenter_edit_service_flow_title",
  "presenter_delete_service_flow",
  "presenter_upload_service_media",
  "presenter_remove_service_media",
  "presenter_upload_service_documents",
  "presenter_manage_service_pages",
  "presenter_present_service_flow",
  "presenter_add_song",
  "presenter_edit_song",
  "presenter_import_song_pdfs",
  "presenter_edit_song_lyrics",
  "presenter_edit_song_chords",
  "presenter_edit_song_details",
  "presenter_edit_song_sections",
  "presenter_edit_song_rights",
  "presenter_add_scripture",
  "presenter_select_translation",
  "presenter_edit_scripture",
  "presenter_add_announcement",
  "presenter_edit_announcement",
  "presenter_present_scripture_text",
  "presenter_clear_scripture_text",
  "presenter_upload_background_images",
  "presenter_upload_background_videos",
  "presenter_categorize_backgrounds",
  "presenter_rename_backgrounds",
  "presenter_apply_backgrounds",
  "presenter_present_backgrounds",
  "presenter_refresh_backgrounds",
  "presenter_dedupe_backgrounds",
  "presenter_delete_backgrounds",
  "presenter_set_countdown_title",
  "presenter_set_countdown_duration",
  "presenter_start_countdown",
  "presenter_stop_countdown",
  "presenter_adjust_lyrics_size",
  "presenter_adjust_scripture_size",
  "presenter_adjust_title_size",
  "presenter_adjust_countdown_size",
  "presenter_adjust_flow_size",
  "presenter_reset_text_sizes",
  "presenter_blank_screen",
  "presenter_restore_screen",
  "presenter_open_audience_display",
  "presenter_open_vocalist_display",
  "presenter_open_instrumentalist_display",
  "presenter_adjust_chord_key",
  "presenter_reset_chord_key",
  "presenter_pad_select_key",
  "presenter_pad_select_sound",
  "presenter_pad_playback",
  "presenter_pad_volume",
  "presenter_pad_filter",
  "presenter_metronome_bpm",
  "presenter_metronome_signature",
  "presenter_metronome_volume",
  "presenter_metronome_mute",
  "presenter_metronome_playback"
]);
const norm = (s: string) => s.trim().toLowerCase();
const validUsername = (s: string) => s.length >= 3 && s.length <= 32 && /^[a-zA-Z0-9_@.-]+$/.test(s) && !s.startsWith(".") && !s.endsWith(".");
const parse = <T>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) as T : fallback; } catch { return fallback; } };
const now = () => new Date().toISOString();
const reply = (body: unknown, status = 200, origin = "https://jtnaanbulacan.github.io") => new Response(status === 204 ? null : JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info, x-content-type, x-upsert",
    "Access-Control-Allow-Methods": "POST, GET, PUT, OPTIONS", "Vary": "Origin" }
});
const digest = async (value: string) => {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, "0")).join("");
};
const secret = (env: Env) => {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) throw new Error("Worker JWT_SECRET is not configured with at least 32 characters.");
  return new TextEncoder().encode(env.JWT_SECRET);
};
const internalEmail = async (key: string) => "u-" + await digest(key) + "@worship.invalid";
const randomPassword = () => {
  // 32-character alphabet; masking to 5 bits keeps each character uniformly random.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map(b => alphabet[b & 31]).join("");
};
async function loadAuthRow(env: Env, usernameKey: string): Promise<AuthRow | null> {
  return await env.DB.prepare(`SELECT a.user_id,a.username,a.username_key,a.role,a.status,a.sections,a.nickname,a.created_at,a.last_sign_in_at,
    u.encrypted_password,u.raw_app_meta_data,u.raw_user_meta_data
    FROM worship_accounts a JOIN auth_users u ON u.id=a.user_id WHERE a.username_key=? LIMIT 1`).bind(usernameKey).first<AuthRow>();
}
function userObject(row: AuthRow | Account, appMeta?: Record<string, unknown>, userMeta?: Record<string, unknown>) {
  return { id: row.user_id, aud: "authenticated", role: "authenticated", email: "u-" + row.username_key,
    app_metadata: appMeta || {}, user_metadata: userMeta || { username: row.username },
    created_at: row.created_at, last_sign_in_at: row.last_sign_in_at };
}
async function issueSession(env: Env, row: AuthRow, appMeta: Record<string, unknown>, userMeta: Record<string, unknown>) {
  // Keep the protected Admin@Mart identity consistently marked as Super Admin in fresh JWTs,
  // even if its imported account metadata contains an older role value.
  const effectiveMeta = isRoot(row) ? { ...appMeta, role: "super_admin" } : appMeta;
  const issued = Math.floor(Date.now() / 1000);
  const access = await new SignJWT({ role: "authenticated", app_metadata: effectiveMeta, user_metadata: userMeta })
    .setProtectedHeader({ alg: "HS256" }).setSubject(row.user_id).setIssuedAt(issued).setExpirationTime("15m").sign(secret(env));
  const refresh = crypto.randomUUID() + "." + crypto.randomUUID();
  const refreshHash = await digest(refresh);
  const created = now();
  await env.DB.prepare("INSERT INTO auth_refresh_sessions (id,user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)")
    .bind(crypto.randomUUID(), row.user_id, refreshHash, new Date(Date.now() + 30 * 86400000).toISOString(), created).run();
  return { access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: 900,
    expires_at: issued + 900, user: userObject(row, effectiveMeta, userMeta) };
}
async function authenticate(req: Request, env: Env) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new Error("Please sign in again.");
  const verified = await jwtVerify(token, secret(env));
  const id = String(verified.payload.sub || "");
  const row = await env.DB.prepare(`SELECT a.user_id,a.username,a.username_key,a.role,a.status,a.sections,a.nickname,a.created_at,a.last_sign_in_at,
    u.encrypted_password,u.raw_app_meta_data,u.raw_user_meta_data FROM worship_accounts a
    JOIN auth_users u ON u.id=a.user_id WHERE a.user_id=? LIMIT 1`).bind(id).first<AuthRow>();
  if (!row || row.status !== "active") throw new Error("Your session is invalid or this account is disabled.");
  return { row, appMeta: parse<Record<string, unknown>>(row.raw_app_meta_data, {}), userMeta: parse<Record<string, unknown>>(row.raw_user_meta_data, {}) };
}
async function requireSuperAdmin(req: Request, env: Env) {
  const auth = await authenticate(req, env);
  if (!isRoot(auth.row)) throw new Error("Only the existing Admin@Mart Super Admin account can manage registered accounts.");
  return auth;
}
async function authAction(req: Request, env: Env) {
  const body = await req.json() as Record<string, unknown>;
  const action = String(body.action || "");
  const username = String(body.username || "").trim();
  const key = norm(username);
  const password = String(body.password || "");
  if (action === "register") {
    if (!validUsername(username)) return reply({ error: "Username must be 3–32 characters and use letters, numbers, @, dot, _ or -." }, 400);
    if (password.length < 8 || password.length > 128) return reply({ error: "Password must be at least 8 characters." }, 400);
    if (key === "admin@mart") return reply({ error: "That username is reserved for the Super Admin." }, 409);
    const exists = await env.DB.prepare("SELECT 1 FROM worship_accounts WHERE username_key=?").bind(key).first();
    if (exists) return reply({ error: "That username is already taken." }, 409);
    const id = crypto.randomUUID(), timestamp = now(), email = await internalEmail(key);
    const hash = await bcrypt.hash(password, 10);
    const appMeta = { role: "member", status: "active", must_change_password: false, permissions: [], permission_schema_version: 2 };
    const userMeta = { username };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO auth_users (id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(id, email, hash, timestamp, JSON.stringify(appMeta), JSON.stringify(userMeta), timestamp, timestamp),
      env.DB.prepare("INSERT INTO worship_accounts (user_id,username,username_key,role,status,sections,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(id, username, key, "member", "active", "[]", timestamp)
    ]);
    return reply({ ok: true, message: "Account created. You can now sign in with your username and password." });
  }
  if (action === "login") {
    if (!username || !password || !validUsername(username)) return reply({ error: "Invalid username or password." }, 401);
    const row = await loadAuthRow(env, key);
    if (!row || row.status !== "active" || !row.encrypted_password || !(await bcrypt.compare(password, row.encrypted_password)))
      return reply({ error: "Invalid username or password, or this account is disabled." }, 401);
    const appMeta = parse<Record<string, unknown>>(row.raw_app_meta_data, {});
    const userMeta = parse<Record<string, unknown>>(row.raw_user_meta_data, { username: row.username });
    const timestamp = now();
    await env.DB.batch([
      env.DB.prepare("UPDATE worship_accounts SET last_sign_in_at=? WHERE user_id=?").bind(timestamp, row.user_id),
      env.DB.prepare("UPDATE auth_users SET last_sign_in_at=?,updated_at=? WHERE id=?").bind(timestamp, timestamp, row.user_id)
    ]);
    row.last_sign_in_at = timestamp;
    const session = await issueSession(env, row, appMeta, userMeta);
    return reply({ session, user: { id: row.user_id, username: row.username, role: isRoot(row) ? "super_admin" : row.role, must_change_password: appMeta.must_change_password === true } });
  }
  if (action === "refresh") {
    const refresh = String(body.refresh_token || "");
    if (!refresh) return reply({ error: "Refresh token is required." }, 401);
    const hash = await digest(refresh);
    const stored = await env.DB.prepare("SELECT id,user_id FROM auth_refresh_sessions WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?")
      .bind(hash, now()).first<{id:string;user_id:string}>();
    if (!stored) return reply({ error: "Your session has expired. Please sign in again." }, 401);
    const auth = await env.DB.prepare(`SELECT a.user_id,a.username,a.username_key,a.role,a.status,a.sections,a.nickname,a.created_at,a.last_sign_in_at,
      u.encrypted_password,u.raw_app_meta_data,u.raw_user_meta_data FROM worship_accounts a JOIN auth_users u ON u.id=a.user_id WHERE a.user_id=?`)
      .bind(stored.user_id).first<AuthRow>();
    if (!auth || auth.status !== "active") return reply({ error: "Your account is disabled." }, 401);
    await env.DB.prepare("UPDATE auth_refresh_sessions SET revoked_at=? WHERE id=?").bind(now(), stored.id).run();
    const session = await issueSession(env, auth, parse(auth.raw_app_meta_data, {}), parse(auth.raw_user_meta_data, {}));
    return reply({ session });
  }
  if (action === "logout") {
    const refresh = String(body.refresh_token || "");
    if (refresh) await env.DB.prepare("UPDATE auth_refresh_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL")
      .bind(now(), await digest(refresh)).run();
    return reply({ ok: true });
  }
  if (action === "reset_password") {
    const caller = await requireSuperAdmin(req, env);
    const targetId = String(body.targetUserId || "");
    if (!/^[0-9a-f-]{36}$/i.test(targetId) || targetId === caller.row.user_id) return reply({ error: "Choose a valid member account. The Super Admin account cannot be reset here." }, 400);
    const target = await env.DB.prepare("SELECT user_id,username,username_key,role,status FROM worship_accounts WHERE user_id=?").bind(targetId).first<Account>();
    if (!target || target.status !== "active" || target.role === "super_admin" || target.username_key === "admin@mart") return reply({ error: "That active member account could not be reset." }, 404);
    const temporaryPassword = randomPassword();
    const hash = await bcrypt.hash(temporaryPassword, 10);
    const auth = await env.DB.prepare("SELECT raw_app_meta_data FROM auth_users WHERE id=?").bind(targetId).first<{raw_app_meta_data:string}>();
    const meta = parse<Record<string, unknown>>(auth?.raw_app_meta_data, {});
    meta.must_change_password = true;
    await env.DB.batch([
      env.DB.prepare("UPDATE auth_users SET encrypted_password=?,raw_app_meta_data=?,updated_at=? WHERE id=?").bind(hash, JSON.stringify(meta), now(), targetId),
      env.DB.prepare("UPDATE auth_refresh_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now(), targetId),
      env.DB.prepare("INSERT INTO worship_password_reset_audit (target_user_id,target_username,reset_by,created_at) VALUES (?,?,?,?)").bind(targetId, target.username, caller.row.user_id, now())
    ]);
    return reply({ ok: true, username: target.username, temporaryPassword, auditLogged: true, message: "Temporary password created. Give it to the member privately." });
  }
  if (action === "redeem_temporary_password") {
    const recoveryUsername = String(body.username || "").trim();
    const recoveryKey = norm(recoveryUsername);
    const temporaryPassword = String(body.temporaryPassword || "");
    const next = String(body.newPassword || "");
    const confirmation = String(body.confirmPassword || "");
    if (!validUsername(recoveryUsername) || !/^[A-Za-z0-9]{8}$/.test(temporaryPassword))
      return reply({ error: "The username or temporary password is invalid, or the temporary password has expired." }, 401);
    if (next.length < 8 || next.length > 128) return reply({ error: "Your new password must be 8–128 characters." }, 400);
    if (next !== confirmation) return reply({ error: "New password and confirmation do not match." }, 400);
    const recoveryRow = await loadAuthRow(env, recoveryKey);
    if (!recoveryRow || recoveryRow.status !== "active") return reply({ error: "The username or temporary password is invalid, or the temporary password has expired." }, 401);
    const attemptIp = req.headers.get("CF-Connecting-IP") || "unknown";
    const attemptKey = await digest(recoveryKey + "|" + attemptIp);
    const attempt = await env.DB.prepare("SELECT attempts,window_started_at,locked_until FROM worship_password_recovery_attempts WHERE attempt_key=?").bind(attemptKey).first<{attempts:number;window_started_at:string;locked_until:string|null}>();
    const timestamp = Date.now();
    if (attempt?.locked_until && Date.parse(attempt.locked_until) > timestamp)
      return reply({ error: "Too many unsuccessful attempts. Please wait 15 minutes before trying again." }, 429);
    if (!recoveryRow.encrypted_password || !(await bcrypt.compare(temporaryPassword, recoveryRow.encrypted_password))) {
      const inWindow = !!attempt && timestamp - Date.parse(attempt.window_started_at) < 15 * 60 * 1000;
      const attempts = inWindow ? Number(attempt?.attempts || 0) + 1 : 1;
      const lockedUntil = attempts >= 5 ? new Date(timestamp + 15 * 60 * 1000).toISOString() : null;
      await env.DB.prepare("INSERT INTO worship_password_recovery_attempts (attempt_key,attempts,window_started_at,locked_until,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(attempt_key) DO UPDATE SET attempts=excluded.attempts,window_started_at=excluded.window_started_at,locked_until=excluded.locked_until,updated_at=excluded.updated_at")
        .bind(attemptKey, attempts, inWindow ? attempt!.window_started_at : now(), lockedUntil, now()).run();
      return reply({ error: lockedUntil ? "Too many unsuccessful attempts. Please wait 15 minutes before trying again." : "The username or temporary password is invalid, or the temporary password has expired." }, lockedUntil ? 429 : 401);
    }
    const appMeta = parse<Record<string, unknown>>(recoveryRow.raw_app_meta_data, {});
    if (appMeta.must_change_password !== true)
      return reply({ error: "No active temporary password was found for this account. Ask Admin@Mart for a new reset." }, 409);
    appMeta.must_change_password = false;
    await env.DB.batch([
      env.DB.prepare("UPDATE auth_users SET encrypted_password=?,raw_app_meta_data=?,updated_at=? WHERE id=?").bind(await bcrypt.hash(next, 10), JSON.stringify(appMeta), now(), recoveryRow.user_id),
      env.DB.prepare("UPDATE auth_refresh_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now(), recoveryRow.user_id),
      env.DB.prepare("DELETE FROM worship_password_recovery_attempts WHERE attempt_key=?").bind(attemptKey)
    ]);
    return reply({ ok: true, message: "Password changed successfully. Sign in with your new password." });
  }
  if (action === "change_temporary_password") {
    const caller = await authenticate(req, env);
    if (caller.appMeta.must_change_password !== true) return reply({ error: "No temporary password change is required." }, 409);
    const next = String(body.newPassword || "");
    if (next.length < 8 || next.length > 128) return reply({ error: "Your new password must be 8–128 characters." }, 400);
    const meta = { ...caller.appMeta, must_change_password: false };
    await env.DB.prepare("UPDATE auth_users SET encrypted_password=?,raw_app_meta_data=?,updated_at=? WHERE id=?")
      .bind(await bcrypt.hash(next, 10), JSON.stringify(meta), now(), caller.row.user_id).run();
    return reply({ ok: true, message: "Password changed successfully. Welcome to the Worship Team Hub." });
  }
  if (action === "profile") {
    const caller = await authenticate(req, env);
    const extraMeta = body.userMetadata && typeof body.userMetadata === "object" ? body.userMetadata as Record<string,unknown> : {};
    const nickname = body.nickname === undefined && extraMeta.nickname === undefined ? undefined : String(body.nickname ?? extraMeta.nickname ?? "").trim();
    if (typeof extraMeta.tutorial_completed === "boolean") caller.userMeta.tutorial_completed = extraMeta.tutorial_completed;
    const nextUsername = body.newUsername === undefined ? undefined : String(body.newUsername).trim();
    const currentPassword = String(body.currentPassword || ""), newPassword = String(body.newPassword || "");
    if (nickname !== undefined && nickname.length > 40) return reply({ error: "Nickname must be 40 characters or fewer." }, 400);
    if (nextUsername !== undefined && !validUsername(nextUsername)) return reply({ error: "Username must be 3–32 characters and use letters, numbers, @, dot, _ or -." }, 400);
    if (newPassword && (newPassword.length < 8 || newPassword.length > 128)) return reply({ error: "New password must be 8–128 characters." }, 400);
    if (newPassword && !currentPassword) return reply({ error: "Enter your current password to change it." }, 400);
    if (nickname === undefined && nextUsername === undefined && !newPassword && Object.keys(extraMeta).length===0) return reply({ error: "No account changes were supplied." }, 400);
    if (newPassword && !(await bcrypt.compare(currentPassword, caller.row.encrypted_password))) return reply({ error: "Your current password is incorrect." }, 401);
    if (nextUsername !== undefined && norm(nextUsername) !== caller.row.username_key) {
      const nextKey = norm(nextUsername);
      if (nextKey === "admin@mart" && caller.row.username_key !== "admin@mart") return reply({ error: "That username is reserved." }, 409);
      const collision = await env.DB.prepare("SELECT 1 FROM worship_accounts WHERE username_key=? AND user_id<>?").bind(nextKey, caller.row.user_id).first();
      if (collision) return reply({ error: "That username is already taken." }, 409);
      caller.userMeta.username = nextUsername;
      await env.DB.prepare("UPDATE worship_accounts SET username=?,username_key=? WHERE user_id=?").bind(nextUsername, nextKey, caller.row.user_id).run();
      await env.DB.prepare("UPDATE auth_users SET email=?,raw_user_meta_data=?,updated_at=? WHERE id=?")
        .bind(await internalEmail(nextKey), JSON.stringify(caller.userMeta), now(), caller.row.user_id).run();
    }
    if (nickname !== undefined) {
      caller.userMeta.nickname = nickname;
      await env.DB.prepare("UPDATE worship_accounts SET nickname=? WHERE user_id=?").bind(nickname || null, caller.row.user_id).run();
    }
    if (newPassword) await env.DB.prepare("UPDATE auth_users SET encrypted_password=?,updated_at=? WHERE id=?")
      .bind(await bcrypt.hash(newPassword, 10), now(), caller.row.user_id).run();
    if (nickname !== undefined || nextUsername !== undefined)
      await env.DB.prepare("UPDATE auth_users SET raw_user_meta_data=?,updated_at=? WHERE id=?").bind(JSON.stringify(caller.userMeta), now(), caller.row.user_id).run();
    return reply({ ok: true, message: "Account details updated.", username: nextUsername ?? caller.row.username, nickname: nickname ?? (caller.row.nickname || caller.userMeta.nickname || "") });
  }
  if (action === "list_service_share_accounts") {
    const caller = await authenticate(req, env);
    const relevant = ["presenter_service_order","presenter_add_service_date","presenter_edit_service_date"];
    // Admin@Mart is the root owner and can manage the recipient list even when
    // no ordinary feature permissions are stored on the root account.
    if (!isRoot(caller.row) && !hasAny(permissionsOf(caller.appMeta),relevant))
      return reply({ error: "Your account needs one of the three Presenter — Service Dates permissions to manage sharing." }, 403);
    const candidates = await env.DB.prepare("SELECT a.user_id,a.username,a.nickname,a.status,a.sections,u.raw_app_meta_data FROM worship_accounts a JOIN auth_users u ON u.id=a.user_id WHERE a.status='active' AND a.username_key<>'admin@mart' ORDER BY lower(COALESCE(a.nickname,a.username)),lower(a.username)").all<{user_id:string;username:string;nickname:string|null;status:string;sections:string;raw_app_meta_data:string}>();
    const accounts = (candidates.results || []).flatMap(account => {
      // Keep the account table's legacy sections value as a fallback for older
      // migrated accounts; current permission edits are mirrored to both fields.
      const metadataPermissions = permissionsOf(parse<Record<string,unknown>>(account.raw_app_meta_data, {}));
      const sectionPermissions = new Set<string>(parse<string[]>(account.sections, []));
      const granted = relevant.filter(permission => metadataPermissions.has(permission)||sectionPermissions.has(permission));
      return granted.length ? [{ user_id:account.user_id,username:account.username,nickname:account.nickname,permissions:granted }] : [];
    });
    return reply({ accounts });
  }
  return reply({ error: "Unknown action." }, 400);
}
async function accessAction(req: Request, env: Env) {
  const caller = await requireSuperAdmin(req, env);
  const body = await req.json() as Record<string, unknown>;
  const action = String(body.action || "");
  if (action === "initialize_permissions_v2") {
    // Preserve existing grants during schema migration. Older records stored
    // permissions in worship_accounts.sections; newer records use auth metadata.
    const members = await env.DB.prepare("SELECT user_id,sections FROM worship_accounts WHERE role<>'super_admin'").all<{user_id:string;sections:string}>();
    let migrated = 0;
    for (const member of members.results || []) {
      const row = await env.DB.prepare("SELECT raw_app_meta_data FROM auth_users WHERE id=?").bind(member.user_id).first<{raw_app_meta_data:string}>();
      const meta = parse<Record<string, unknown>>(row?.raw_app_meta_data, {});
      if (Number(meta.permission_schema_version || 0) >= 2) continue;
      const stored = Array.isArray(meta.permissions) ? meta.permissions :
        parse<unknown>(member.sections || "[]", []);
      const permissions = Array.isArray(stored)
        ? [...new Set(stored.filter((x): x is string => typeof x === "string" && ALLOWED.has(x)))]
        : [];
      meta.permissions = permissions;
      meta.permission_schema_version = 2;
      await env.DB.prepare("UPDATE auth_users SET raw_app_meta_data=?,updated_at=? WHERE id=?")
        .bind(JSON.stringify(meta), now(), member.user_id).run();
      migrated++;
    }
    return reply({ ok: true, migrated, reset: 0, schemaVersion: 2 });
  }
  if (action === "update_permissions") {
    const targetId = String(body.targetUserId || "");
    const input = body.permissions;
    if (!/^[0-9a-f-]{36}$/i.test(targetId) || targetId === caller.row.user_id) return reply({ error: "Choose a valid member account." }, 400);
    if (!Array.isArray(input) || input.some(x => typeof x !== "string" || !ALLOWED.has(x))) return reply({ error: "The permission list contains an unsupported permission." }, 400);
    const target = await env.DB.prepare("SELECT user_id,username,username_key,role FROM worship_accounts WHERE user_id=?").bind(targetId).first<Account>();
    if (!target || target.role === "super_admin" || target.username_key === "admin@mart") return reply({ error: "The selected member account cannot be changed." }, 404);
    const permissions = [...new Set(input as string[])];
    const auth = await env.DB.prepare("SELECT raw_app_meta_data FROM auth_users WHERE id=?").bind(targetId).first<{raw_app_meta_data:string}>();
    const meta = parse<Record<string, unknown>>(auth?.raw_app_meta_data, {});
    meta.permissions = permissions;
    meta.permission_schema_version = 2;
    await env.DB.batch([
      env.DB.prepare("UPDATE auth_users SET raw_app_meta_data=?,updated_at=? WHERE id=?").bind(JSON.stringify(meta), now(), targetId),
      env.DB.prepare("UPDATE worship_accounts SET sections=? WHERE user_id=?").bind(JSON.stringify(permissions), targetId)
    ]);
    return reply({ ok: true, targetUserId: targetId, permissions, updatedBy: caller.row.user_id });
  }
  if (action === "update_nickname") {
    const targetId = String(body.targetUserId || "");
    const nickname = String(body.nickname || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(targetId) || targetId === caller.row.user_id || nickname.length > 40) return reply({ error: "Choose a valid member and a nickname of 40 characters or fewer." }, 400);
    const target = await env.DB.prepare("SELECT user_id,username,username_key,role FROM worship_accounts WHERE user_id=?").bind(targetId).first<Account>();
    if (!target || target.role === "super_admin" || target.username_key === "admin@mart") return reply({ error: "The selected account cannot be edited." }, 404);
    const auth = await env.DB.prepare("SELECT raw_user_meta_data FROM auth_users WHERE id=?").bind(targetId).first<{raw_user_meta_data:string}>();
    const meta = parse<Record<string, unknown>>(auth?.raw_user_meta_data, {});
    meta.nickname = nickname;
    await env.DB.batch([
      env.DB.prepare("UPDATE auth_users SET raw_user_meta_data=?,updated_at=? WHERE id=?").bind(JSON.stringify(meta), now(), targetId),
      env.DB.prepare("UPDATE worship_accounts SET nickname=? WHERE user_id=?").bind(nickname || null, targetId)
    ]);
    return reply({ ok: true, targetUserId: targetId, nickname });
  }
  return reply({ error: "Unknown action." }, 400);
}

const TABLES: Record<string,string[]> = {
  church_records:["collection","id","data","updated_at"],
  worship_accounts:["user_id","username","username_key","role","status","sections","created_at","nickname","last_sign_in_at"],
  worship_app_settings:["id","enabled","notice","updated_by","updated_at","lyrics_color","chords_color","church_logo_url","church_logo_path"],
  worship_auth_settings:["id","bootstrap_used"],
  worship_live_sessions:["id","playlist_id","song_id","song_index","transpose","scroll_position","annotations","is_live","controller_user_id","updated_by","updated_at","session_code","created_at","presentation_state"],
  worship_live_state:["id","playlist_id","song_id","song_index","transpose","scroll_position","annotations","is_live","controller_user_id","updated_by","updated_at","session_code"],
  worship_password_reset_audit:["id","target_user_id","target_username","reset_by","created_at"],
  worship_playlist_name_options:["id","name","created_by","created_at"],
  worship_playlist_songs:["id","playlist_id","song_id","position"],
  worship_playlist_shares:["id","playlist_id","shared_with_user_id","shared_with_username","shared_with_nickname","shared_by_user_id","shared_by_username","created_at"],
  worship_playlists:["id","name","description","event_date","created_by","created_at"],
  worship_presentation_assets:["id","title","asset_type","category","storage_path","mime_type","size_bytes","created_by","created_at","file_hash"],
  worship_service_flow:["playlist_id","items","created_by","updated_at"],
  worship_songs:["id","title","artist","original_key","last_transpose","lyrics_chords","notes","backdrop_json","created_by","created_at","updated_at","rights_status","rights_license","rights_source_url","rights_attribution","rights_territory","rights_notes","lyrics_rights_status","music_rights_status","arrangement_rights_status","rights_verified_at","rights_verified_by"],
  worship_song_arrangements:["id","song_id","name","lyrics_chords","original_key","last_transpose","is_original","created_by","created_at","updated_at"],
  patch_1_1_backup_worship_playlists:["id","name","description","event_date","created_by","created_at"],
  patch_1_1_backup_worship_playlist_songs:["id","playlist_id","song_id","position"]
};
const JSON_FIELDS: Record<string,string[]> = {
  worship_accounts:["sections"], worship_live_sessions:["annotations","presentation_state"],
  worship_live_state:["annotations"], worship_service_flow:["items"], worship_songs:["backdrop_json"], church_records:["data"]
};
function permissionsOf(meta:Record<string,unknown>){
  const value=meta.permissions;
  if(Array.isArray(value))return new Set(value.filter(x=>typeof x==="string") as string[]);
  if(value&&typeof value==="object")return new Set(Object.entries(value as Record<string,unknown>).filter(([,v])=>v===true).map(([k])=>k));
  return new Set<string>();
}
function hasAny(set:Set<string>,keys:string[]){return keys.some(k=>set.has(k));}
// Admin@Mart is a reserved, unique login identity. Use its normalized account key as the
// authoritative root identity so an imported/stale role value cannot lock the owner out.
// The account must still be active; ordinary accounts cannot register or rename to this key.
function isRoot(row:AuthRow){return row.status==="active"&&norm(row.username_key)==="admin@mart";}
function parseRow(table:string,row:Record<string,unknown>){
  const out={...row};
  for(const key of JSON_FIELDS[table]||[])if(typeof out[key]==="string")out[key]=parse(out[key] as string,[]);
  if(table==="worship_accounts"&&typeof out.sections==="string")out.sections=parse(out.sections,[]);
  for(const key of ["enabled","is_live","bootstrap_used","is_original"])if(key in out)out[key]=out[key]===1||out[key]===true;
  return out;
}
const SERVICE_ORDER_PERMISSIONS=["presenter_service_order","presenter_add_service_date","presenter_edit_service_date","presenter_delete_service_date","presenter_add_service_songs","presenter_remove_service_songs","presenter_arrange_service_songs","presenter_song_presentation","hub_setlist"];
function canReadServiceOrder(perms:Set<string>){return hasAny(perms,SERVICE_ORDER_PERMISSIONS)}
async function canManageServiceAccess(env:Env,userId:string,root:boolean,perms:Set<string>,playlistId:string){
  if(root)return true;
  const own=await env.DB.prepare("SELECT created_by FROM worship_playlists WHERE id=?").bind(playlistId).first<{created_by:string}>();
  if(own?.created_by===userId&&canReadServiceOrder(perms))return true;
  if(!canReadServiceOrder(perms))return false;
  const shared=await env.DB.prepare("WITH RECURSIVE reachable(user_id) AS (SELECT created_by FROM worship_playlists WHERE id=? UNION SELECT s.shared_with_user_id FROM worship_playlist_shares s JOIN reachable r ON s.shared_by_user_id=r.user_id WHERE s.playlist_id=?) SELECT 1 AS ok FROM reachable WHERE user_id=? LIMIT 1").bind(playlistId,playlistId,userId).first();
  return !!shared;
}
async function canAccessService(env:Env,userId:string,root:boolean,perms:Set<string>,playlistId:string){
  if(await canManageServiceAccess(env,userId,root,perms,playlistId))return true;
  const live=await env.DB.prepare("SELECT 1 AS ok FROM worship_live_sessions WHERE playlist_id=? AND is_live=1 LIMIT 1").bind(playlistId).first();
  return !!live;
}
async function authorizeData(env:Env,auth:{row:AuthRow;appMeta:Record<string,unknown>}|null,table:string,op:string,payload:unknown,filters:{column:string;op:string;value:unknown}[]){
  const row=auth?.row||null, root=!!row&&isRoot(row), perms=permissionsOf(auth?.appMeta||{});
  if(table==="church_records")return true;
  if(table==="worship_app_settings"){
    if(op==="select")return true;
    const id=(payload as Record<string,unknown>|null)?.id??filters.find(x=>x.column==="id"&&x.op==="eq")?.value;
    if(id==="maintenance")return root;
    if(id==="branding")return root||!!row&&hasAny(perms,["presenter_branding"]);
    if(id==="display"||id==="display_colors")return !!row&&hasAny(perms,["hub_settings_customization","presenter_settings_customization"]);
    return root;
  }
  if(!row||row.status!=="active")return false;
  if(table==="worship_accounts")return op==="select"&&root;
  if(table==="worship_auth_settings"||table==="worship_password_reset_audit"||table.startsWith("patch_1_1_backup_"))return root;
  if(table==="worship_song_arrangements"){
    if(op==="select")return true;
    const manage=root||hasAny(perms,["hub_song_library","hub_add_song","presenter_song_library","presenter_add_song","presenter_edit_song","presenter_edit_song_lyrics","presenter_edit_song_chords","presenter_edit_song_details","presenter_edit_song_sections"]);
    if(op==="insert")return manage;
    if(op==="update"){
      const fields=payload&&typeof payload==="object"&&!Array.isArray(payload)?Object.keys(payload as Record<string,unknown>):[];
      if(fields.includes("last_transpose")&&fields.every(x=>["last_transpose","updated_at"].includes(x))){
        const id=filters.find(x=>x.column==="id"&&x.op==="eq")?.value,transpose=(payload as any)?.last_transpose;
        if(!id||!Number.isInteger(transpose)||transpose < -11||transpose > 11)return false;
        const song=await env.DB.prepare("SELECT song_id FROM worship_song_arrangements WHERE id=?").bind(String(id)).first<{song_id:string}>();
        if(!song)return false;
        const active=await env.DB.prepare("SELECT 1 AS ok FROM worship_live_sessions WHERE song_id=? AND is_live=1 AND controller_user_id=? LIMIT 1").bind(song.song_id,row.user_id).first();
        return !!active;
      }
      return manage;
    }
    if(op==="delete"){const id=filters.find(x=>x.column==="id"&&x.op==="eq")?.value;if(!id)return false;const existing=await env.DB.prepare("SELECT is_original FROM worship_song_arrangements WHERE id=?").bind(String(id)).first<{is_original:number}>();return manage&&existing?.is_original!==1;}
  }
  if(table==="worship_songs"){
    if(op==="select")return true; // any active account may read; dataAction limits joiners to live-session songs
    if(op==="insert")return root||hasAny(perms,["hub_add_song","presenter_song_library","presenter_add_song"]);
    if(op==="update"){const fields=payload&&typeof payload==="object"&&!Array.isArray(payload)?Object.keys(payload as Record<string,unknown>):[];if(fields.length===1&&fields[0]==="backdrop_json")return root||hasAny(perms,["presenter_background_layout","presenter_apply_backgrounds"]);if(fields.length===1&&fields[0]==="last_transpose"){const songId=filters.find(x=>x.column==="id"&&x.op==="eq")?.value,transpose=(payload as any)?.last_transpose;if(!songId||!Number.isInteger(transpose)||transpose < -11||transpose > 11)return false;/* The active session controller is the authority for the shared chord key. Requiring a second, unrelated song-library/presentation permission here blocked legitimate Worship Hub controllers. Keep the write narrowly scoped to the currently selected song in that controller's live session. */const active=await env.DB.prepare("SELECT 1 AS ok FROM worship_live_sessions WHERE song_id=? AND is_live=1 AND controller_user_id=? LIMIT 1").bind(String(songId),row.user_id).first();return !!active;}return root||hasAny(perms,["hub_song_library","presenter_song_library","presenter_edit_song","presenter_edit_song_lyrics","presenter_edit_song_chords","presenter_edit_song_details","presenter_edit_song_sections","presenter_edit_song_rights"]);}
    if(op==="delete")return root||hasAny(perms,["hub_song_library","presenter_song_library"]);
  }
  if(table==="worship_playlists"){
    if(op==="select"){
      if(root)return true;
      const ids=filters.filter(x=>x.column==="id"&&x.op==="eq").map(x=>String(x.value));
      if(ids.length)return canAccessService(env,row.user_id,false,perms,ids[0]);
      return canReadServiceOrder(perms);
    }
    if(op==="insert")return root||((payload as any)?.created_by===row.user_id&&hasAny(perms,["presenter_service_order","presenter_add_service_date","hub_setlist"]));
    const id=filters.find(x=>x.column==="id"&&x.op==="eq")?.value;
    const accessible=!!id&&await canManageServiceAccess(env,row.user_id,root,perms,String(id));
    if(op==="update")return root||(accessible&&hasAny(perms,["presenter_service_order","presenter_edit_service_date","hub_setlist"]));
    if(op==="delete")return root||(accessible&&hasAny(perms,["presenter_service_order","presenter_delete_service_date","hub_setlist"]));
  }
  if(table==="worship_playlist_songs"){
    const playlistId=String((payload as any)?.playlist_id||filters.find(x=>x.column==="playlist_id"&&x.op==="eq")?.value||"");
    if(op==="select")return root||!playlistId||canAccessService(env,row.user_id,false,perms,playlistId);
    const id=filters.find(x=>x.column==="id"&&x.op==="eq")?.value;
    const actualPlaylist=playlistId||(id?(await env.DB.prepare("SELECT playlist_id FROM worship_playlist_songs WHERE id=?").bind(String(id)).first<{playlist_id:string}>())?.playlist_id:"");
    if(!actualPlaylist)return false;
    const accessible=await canManageServiceAccess(env,row.user_id,root,perms,actualPlaylist);
    if(op==="insert")return root||(accessible&&hasAny(perms,["presenter_service_order","presenter_add_service_songs","hub_setlist"]));
    if(op==="update")return root||(accessible&&hasAny(perms,["presenter_service_order","presenter_arrange_service_songs","hub_setlist"]));
    if(op==="delete")return root||(accessible&&hasAny(perms,["presenter_service_order","presenter_remove_service_songs","hub_setlist"]));
  }
  if(table==="worship_playlist_shares"){
    const playlistId=String((payload as any)?.playlist_id||filters.find(x=>x.column==="playlist_id"&&x.op==="eq")?.value||"");
    if(op==="select")return root||!!playlistId&&canReadServiceOrder(perms)&&await canAccessService(env,row.user_id,false,perms,playlistId);
    if(op==="insert")return root||!!playlistId&&canReadServiceOrder(perms)&&await canManageServiceAccess(env,row.user_id,false,perms,playlistId);
    if(op==="delete"){
      const id=filters.find(x=>x.column==="id"&&x.op==="eq")?.value;
      if(!id)return false;
      const grant=await env.DB.prepare("SELECT playlist_id,shared_by_user_id FROM worship_playlist_shares WHERE id=?").bind(String(id)).first<{playlist_id:string;shared_by_user_id:string}>();
      if(!grant)return false;
      const owner=await env.DB.prepare("SELECT created_by FROM worship_playlists WHERE id=?").bind(grant.playlist_id).first<{created_by:string}>();
      return root||grant.shared_by_user_id===row.user_id||owner?.created_by===row.user_id;
    }
  }
  if(table==="worship_live_sessions"||table==="worship_live_state"){
    if(op==="select")return true; // any active account may follow a live session; dataAction hides ended sessions (history) from non-admins
    if(op==="insert")return root||((payload as any)?.controller_user_id===row.user_id&&hasAny(perms,["hub_live_session"]))||((payload as any)?.controller_user_id===row.user_id&&hasAny(perms,["presenter_song_presentation"])&&hasAny(perms,["presenter_presentation_controls"]));
    const id=filters.find(x=>x.column==="id"&&x.op==="eq")?.value;
    const current=id?(table==="worship_live_sessions"?await env.DB.prepare("SELECT controller_user_id,presentation_state FROM worship_live_sessions WHERE id=?").bind(String(id)).first<{controller_user_id:string|null;presentation_state:string|null}>():await env.DB.prepare("SELECT controller_user_id FROM worship_live_state WHERE id=?").bind(String(id)).first<{controller_user_id:string|null;presentation_state?:string|null}>()):null;
    const controller=current?.controller_user_id===row.user_id||!current?.controller_user_id;
    if(root)return true;
    if(!controller)return false;
    if(op==="update"&&payload&&typeof payload==="object"&&!Array.isArray(payload)){
      const change=payload as Record<string,unknown>,keys=Object.keys(change).sort();
      const transposeOnly=keys.length===3&&keys[0]==="transpose"&&keys[1]==="updated_at"&&keys[2]==="updated_by";
      const validTranspose=Number.isInteger(change.transpose)&&Number(change.transpose)>=-11&&Number(change.transpose)<=11&&change.updated_by===row.user_id&&typeof change.updated_at==="string";
      if(transposeOnly&&validTranspose&&(perms.has("presenter_adjust_chord_key")||(Number(change.transpose)===0&&perms.has("presenter_reset_chord_key"))))return true;
    }
    if(hasAny(perms,["hub_live_session","presenter_presentation_controls"]))return true;
    if(op==="update"&&payload&&typeof payload==="object"&&!Array.isArray(payload)){
      const next=(payload as any).presentation_state;
      const previous=parse(current?.presentation_state||"{}",{} as Record<string,any>);
      if(next&&typeof next==="object"&&!Array.isArray(next)){
        const equalExcept=(keys:string[])=>{const a={...previous},b={...next};for(const key of keys){delete a[key];delete b[key];}return JSON.stringify(a)===JSON.stringify(b)};
        const flowType=String(next.custom_slide?.type||"");
        if(["service_flow","service_media","service_document"].includes(flowType)&&hasAny(perms,["presenter_service_flow","presenter_present_service_flow"])&&equalExcept(["custom_slide","blank","slide_index"]))return true;
        const oldSizes=previous.text_sizes&&typeof previous.text_sizes==="object"?previous.text_sizes:{};
        const newSizes=next.text_sizes&&typeof next.text_sizes==="object"?next.text_sizes:{};
        const sizePermissions:Record<string,string>={lyrics:"presenter_adjust_lyrics_size",body:"presenter_adjust_scripture_size",title:"presenter_adjust_title_size",countdown:"presenter_adjust_countdown_size",serviceFlow:"presenter_adjust_flow_size"};
        const changed=Object.keys({...oldSizes,...newSizes}).filter(key=>Number(oldSizes[key]??100)!==Number(newSizes[key]??100));
        const canAdjustAll=hasAny(perms,["presenter_stage_display","presenter_reset_text_sizes"]);
        const canAdjustChanged=changed.length>0&&changed.every(key=>!!sizePermissions[key]&&perms.has(sizePermissions[key]));
        if((canAdjustAll||canAdjustChanged)&&equalExcept(["text_sizes"]))return true;
      }
    }
    return false;
  }
  if(table==="worship_presentation_assets"){
    if(op==="select")return root||hasAny(perms,["hub_background_layout","presenter_background_layout","presenter_background_media","presenter_upload_background_images","presenter_upload_background_videos","presenter_apply_backgrounds","presenter_present_backgrounds","presenter_refresh_backgrounds","presenter_rename_backgrounds","presenter_categorize_backgrounds","presenter_delete_backgrounds","presenter_dedupe_backgrounds","presenter_song_presentation"]);
    if(op==="insert")return root||hasAny(perms,["hub_background_layout","presenter_background_media","presenter_upload_background_images","presenter_upload_background_videos"]);
    if(op==="update")return root||hasAny(perms,["hub_background_layout","presenter_background_media","presenter_rename_backgrounds","presenter_categorize_backgrounds"]);
    if(op==="delete")return root||hasAny(perms,["hub_background_layout","presenter_background_media","presenter_delete_backgrounds","presenter_dedupe_backgrounds"]);
  }
  if(table==="worship_service_flow"){
    if(op==="select")return root||hasAny(perms,["presenter_song_presentation","presenter_service_flow","presenter_add_service_flow","presenter_edit_service_flow","presenter_delete_service_flow","presenter_upload_service_media","presenter_remove_service_media","presenter_upload_service_documents","presenter_manage_service_pages","presenter_present_service_flow"]);
    if(op==="insert")return root||hasAny(perms,["presenter_service_flow","presenter_add_service_flow","presenter_add_custom_service_flow"]);
    if(op==="update")return root||hasAny(perms,["presenter_service_flow","presenter_add_service_flow","presenter_edit_service_flow","presenter_upload_service_media","presenter_remove_service_media","presenter_upload_service_documents","presenter_manage_service_pages"]);
    if(op==="delete")return root||hasAny(perms,["presenter_service_flow","presenter_delete_service_flow"]);
  }
  if(table==="worship_playlist_name_options"){
    if(op==="select")return true;
    return root;
  }
  return false;
}
const safeIdentifier=(value:string,allowed:string[])=>{
  if(!allowed.includes(value))throw new Error("Unsupported database column: "+value);
  return '"'+value+'"';
};

async function storageObjectsQuery(req:Request,env:Env,body:Record<string,any>){
  const auth=await authenticate(req,env),perms=permissionsOf(auth.appMeta);
  if(!env.R2)return reply({error:"Cloudflare R2 binding is not configured."},503);
  const bucket=String(body.filters?.find((x:any)=>x.column==="bucket_id"&&x.op==="eq")?.value||"worship-backdrops");
  if(!["worship-backdrops","church-branding"].includes(bucket))return reply({error:"Unknown storage bucket."},400);
  const canList=bucket==="church-branding"?hasAny(perms,["presenter_branding"]):hasAny(perms,["hub_background_layout","presenter_background_layout","presenter_background_media","presenter_upload_background_images","presenter_upload_background_videos","presenter_upload_service_media","presenter_upload_service_documents","presenter_song_presentation"]);
  if(!isRoot(auth.row)&&!canList)return reply({error:"You do not have permission to list uploaded media."},403);
  const prefix=bucket+"/";
  const listed=await env.R2.list({prefix,limit:1000});
  const rows=(listed.objects||[]).map(o=>({name:o.key.slice(prefix.length),metadata:o.customMetadata||{},bucket_id:bucket}));
  return reply({data:rows,error:null});
}
async function storageAction(req:Request,env:Env,url:URL){
  if(!env.R2)return reply({error:"Cloudflare R2 binding is not configured."},503);
  const parts=url.pathname.split("/").filter(Boolean);
  if(parts[0]!=="api"||parts[1]!=="storage")return reply({error:"Not found."},404);
  if(parts[2]==="remove"&&req.method==="POST"){
    const auth=await authenticate(req,env),perms=permissionsOf(auth.appMeta);
    const body=await req.json() as {bucket?:string;paths?:string[]};
    const bucket=String(body.bucket||"");
    if(!["worship-backdrops","church-branding"].includes(bucket)||!Array.isArray(body.paths))return reply({error:"Invalid storage removal request."},400);
    const canDelete=isRoot(auth.row)||hasAny(perms,["hub_background_layout","presenter_background_media","presenter_delete_backgrounds","presenter_dedupe_backgrounds","presenter_branding"]);
    if(!canDelete)return reply({error:"You do not have permission to delete uploaded media."},403);
    await env.R2.delete(body.paths.map(p=>bucket+"/"+String(p).replace(/^\/+/, "")));
    return reply({data:body.paths.map(name=>({name})),error:null});
  }
  if(parts[2]==="list"&&req.method==="POST")return await storageObjectsQuery(req,env,await req.json() as Record<string,any>);
  if(parts.length<4)return reply({error:"A storage object path is required."},400);
  const bucket=decodeURIComponent(parts[2]);
  if(!["worship-backdrops","church-branding"].includes(bucket))return reply({error:"Unknown storage bucket."},404);
  const key=bucket+"/"+parts.slice(3).map(decodeURIComponent).join("/");
  if(req.method==="GET"||req.method==="HEAD"){
    const rangeHeader=req.headers.get("Range");
    const rangeMatch=rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);
    let rangeOptions:{offset?:number;length?:number;suffix?:number}|undefined;
    if(rangeHeader){
      if(!rangeMatch)return new Response(null,{status:416,headers:{"Content-Range":"bytes */*","Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*"}});
      const startText=rangeMatch[1],endText=rangeMatch[2];
      if(!startText&&!endText)return new Response(null,{status:416,headers:{"Content-Range":"bytes */*","Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*"}});
      if(!startText){const suffix=Number(endText);if(!Number.isSafeInteger(suffix)||suffix<=0)return new Response(null,{status:416,headers:{"Content-Range":"bytes */*","Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*"}});rangeOptions={suffix}}
      else{
        const offset=Number(startText),end=endText?Number(endText):undefined;
        if(!Number.isSafeInteger(offset)||offset<0||(end!==undefined&&(!Number.isSafeInteger(end)||end<offset)))return new Response(null,{status:416,headers:{"Content-Range":"bytes */*","Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*"}});
        rangeOptions={offset,...(end!==undefined?{length:end-offset+1}:{})};
      }
    }
    const object=await env.R2.get(key,rangeOptions?{range:rangeOptions}:undefined);
    if(!object)return reply({error:"File not found."},404);
    const headers=new Headers({"Cache-Control":"public, max-age=3600","Access-Control-Allow-Origin":"*","Accept-Ranges":"bytes"});
    if(object.httpMetadata?.contentType)headers.set("Content-Type",object.httpMetadata.contentType);
    if(rangeHeader){
      const total=object.size,requestedStart=rangeMatch![1],requestedEnd=rangeMatch![2];
      const offset=requestedStart?Number(requestedStart):Math.max(0,total-Number(requestedEnd));
      const end=requestedStart?(requestedEnd?Math.min(Number(requestedEnd),total-1):total-1):total-1;
      const length=end-offset+1;
      if(length<=0||offset>=total)return new Response(null,{status:416,headers:{"Content-Range":`bytes */${total}`,"Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*"}});
      headers.set("Content-Range",`bytes ${offset}-${end}/${total}`);
      headers.set("Content-Length",String(length));
      return new Response(req.method==="HEAD"?null:object.body,{status:206,headers});
    }
    headers.set("Content-Length",String(object.size));
    return new Response(req.method==="HEAD"?null:object.body,{headers});
  }
  if(req.method==="PUT"){
    const auth=await authenticate(req,env),perms=permissionsOf(auth.appMeta);
    const isBrand=bucket==="church-branding";
    const contentType=(req.headers.get("X-Content-Type")||"application/octet-stream").split(";")[0].trim().toLowerCase();
    const path=key.slice(bucket.length+1);
    const isServiceMedia=path.startsWith("service-flow-media/");
    const isServiceDocument=path.startsWith("service-flow/");
    const imageTypes=["image/jpeg","image/png","image/webp","image/gif"];
    const videoTypes=["video/mp4","video/webm","video/quicktime"];
    const documentTypes=["application/pdf","application/vnd.openxmlformats-officedocument.presentationml.presentation"];
    const isImage=imageTypes.includes(contentType),isVideo=videoTypes.includes(contentType),isDocument=documentTypes.includes(contentType);
    const size=Number(req.headers.get("Content-Length")||0);
    if(size>100*1024*1024)return reply({error:"Uploads are limited to 100 MB."},413);
    if(isBrand){
      if(!isRoot(auth.row)&&!perms.has("presenter_branding"))return reply({error:"You do not have permission to upload church branding."},403);
    }else if(isServiceMedia){
      if(!isImage&&!isVideo)return reply({error:"Service Flow media must be JPG, PNG, WebP, GIF, MP4, WebM, or MOV."},415);
      if(!isRoot(auth.row)&&!hasAny(perms,["presenter_service_flow","presenter_upload_service_media"]))return reply({error:"You do not have permission to upload Service Flow media."},403);
    }else if(isServiceDocument){
      if(!isDocument)return reply({error:"Service Flow documents must be PDF or PPTX."},415);
      if(!isRoot(auth.row)&&!hasAny(perms,["presenter_service_flow","presenter_upload_service_documents"]))return reply({error:"You do not have permission to upload Service Flow documents."},403);
    }else{
      if(!isImage&&!isVideo)return reply({error:"Backgrounds must be JPG, PNG, WebP, GIF, MP4, WebM, or MOV."},415);
      const permission=isImage?["hub_background_layout","presenter_background_media","presenter_upload_background_images"]:["hub_background_layout","presenter_background_media","presenter_upload_background_videos"];
      if(!isRoot(auth.row)&&!hasAny(perms,permission))return reply({error:"You do not have permission to upload this background media type."},403);
    }
    const upsert=req.headers.get("X-Upsert")==="true";
    if(!upsert&&await env.R2.get(key))return reply({error:"A file already exists at this path."},409);
    await env.R2.put(key,req.body,{httpMetadata:{contentType},customMetadata:{bucket,uploadedBy:auth.row.user_id}});
    return reply({data:{path:key.slice(bucket.length+1)},error:null});
  }
  return reply({error:"Method not allowed."},405);
}


async function realtimeAction(req:Request,env:Env,url:URL){
  const path=url.pathname;
  if(path==="/api/realtime/snapshot"&&req.method==="POST"){
    const body=await req.json() as Record<string,any>;
    const filters=body.filter?(()=>{const m=String(body.filter).match(/^([a-zA-Z_]+)=eq\.(.+)$/);return m?[{column:m[1],op:"eq",value:m[2]}]:[]})():[];
    const proxy=new Request(url.toString(),{method:"POST",headers:req.headers,body:JSON.stringify({schema:"public",table:body.table,operation:"select",columns:"*",filters,orders:[],limit:200})});
    return dataAction(proxy,env);
  }
  if(path==="/api/realtime/broadcast"&&req.method==="POST"){
    const auth=await authenticate(req,env),body=await req.json() as {channel?:string;payload?:unknown};
    const channel=String(body.channel||"");if(!channel||channel.length>120)return reply({error:"Invalid channel."},400);
    await env.DB.prepare("INSERT INTO realtime_broadcasts (channel,payload,created_at) VALUES (?,?,?)").bind(channel,JSON.stringify(body.payload??{}),now()).run();
    return reply({ok:true});
  }
  if(path==="/api/realtime/broadcast"&&req.method==="GET"){
    const auth=await authenticate(req,env),channel=url.searchParams.get("channel")||"",since=Number(url.searchParams.get("since")||0);
    if(!channel||channel.length>120)return reply({error:"Invalid channel."},400);
    if(url.searchParams.get("latest")==="1"){
      const latest=await env.DB.prepare("SELECT COALESCE(MAX(id),0) AS cursor FROM realtime_broadcasts WHERE channel=?").bind(channel).first<{cursor:number}>();
      return reply({data:[],cursor:Number(latest?.cursor)||0});
    }
    const rows=await env.DB.prepare("SELECT id,payload,created_at FROM realtime_broadcasts WHERE channel=? AND id>? ORDER BY id ASC LIMIT 100").bind(channel,since).all<{id:number;payload:string;created_at:string}>();
    return reply({data:(rows.results||[]).map(x=>({id:x.id,payload:parse(x.payload,{}),created_at:x.created_at}))});
  }
  if(path==="/api/realtime/presence"&&req.method==="POST"){
    const auth=await authenticate(req,env),body=await req.json() as {channel?:string;state?:unknown};
    const channel=String(body.channel||"");if(!channel||channel.length>120)return reply({error:"Invalid channel."},400);
    await env.DB.prepare("INSERT INTO realtime_presence(channel,user_id,state,updated_at) VALUES (?,?,?,?) ON CONFLICT(channel,user_id) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at")
      .bind(channel,auth.row.user_id,JSON.stringify(body.state??{}),now()).run();
    return reply({ok:true});
  }
  if(path==="/api/realtime/presence"&&req.method==="GET"){
    const auth=await authenticate(req,env),channel=url.searchParams.get("channel")||"";
    const rows=await env.DB.prepare("SELECT user_id,state FROM realtime_presence WHERE channel=? AND updated_at>?").bind(channel,new Date(Date.now()-30000).toISOString()).all<{user_id:string;state:string}>();
    const data:Record<string,unknown>={};for(const row of rows.results||[])data[row.user_id]=parse(row.state,{});
    return reply({data});
  }
  return reply({error:"Not found."},404);
}

async function dataAction(req:Request,env:Env){
  const body=await req.json() as Record<string,any>;
  const schema=String(body.schema||"public"),table=String(body.table||""),op=String(body.operation||"select");
  if(schema==="storage"&&table==="objects"&&op==="select")return await storageObjectsQuery(req,env,body);
  const allowed=TABLES[table];
  if(schema!=="public"||!allowed)return reply({error:"Unsupported table or schema."},400);
  if(!["select","insert","update","delete","upsert"].includes(op))return reply({error:"Unsupported operation."},400);
  let auth:null|{row:AuthRow;appMeta:Record<string,unknown>}=null;
  try{auth=await authenticate(req,env)}catch{}
  const payload=body.payload;
  const filters=Array.isArray(body.filters)?body.filters:[];
  const authorizationOperation=op==="upsert"?"insert":op;
  if(!await authorizeData(env,auth,table,authorizationOperation,payload,filters))return reply({error:"You do not have permission to access or change this data."},403);
  try{
    const filterSql:string[]=[];const values:unknown[]=[];
    for(const f of filters){
      const col=safeIdentifier(String(f.column),allowed),value=f.value;
      if(f.op==="in"&&Array.isArray(value)){if(!value.length){filterSql.push("1=0");continue;}filterSql.push(col+" IN ("+value.map(()=>"?").join(",")+")");values.push(...value);}
      else if(f.op==="is"&&value===null)filterSql.push(col+" IS NULL");
      else{const opMap:Record<string,string>={eq:"=",neq:"<>",gt:">",gte:">=",lt:"<",lte:"<="};const sqlOp=opMap[f.op];if(!sqlOp)throw new Error("Unsupported filter operator.");filterSql.push(col+" "+sqlOp+" ?");values.push(value);}
    }
    if(op==="select"&&auth&&!isRoot(auth.row)){
      if(table==="worship_live_sessions"){
        // Session History stays Super Admin only: everyone else sees live sessions only (or one session looked up by its id).
        filterSql.push("is_live=1");
      }
      const serviceRead=canReadServiceOrder(permissionsOf(auth.appMeta));
      const shareCte="WITH RECURSIVE reachable(playlist_id,user_id) AS (SELECT p.id,s.shared_with_user_id FROM worship_playlists p JOIN worship_playlist_shares s ON s.playlist_id=p.id AND s.shared_by_user_id=p.created_by UNION SELECT s.playlist_id,s.shared_with_user_id FROM worship_playlist_shares s JOIN reachable r ON r.playlist_id=s.playlist_id AND r.user_id=s.shared_by_user_id)";
      if(table==="worship_song_arrangements"&&!hasAny(permissionsOf(auth.appMeta),["hub_song_library","hub_add_song","hub_setlist","hub_live_session","presenter_song_library","presenter_add_song","presenter_song_presentation"])){
        filterSql.push("song_id IN (SELECT song_id FROM worship_playlist_songs WHERE playlist_id IN (SELECT playlist_id FROM worship_live_sessions WHERE is_live=1) OR song_id IN (SELECT song_id FROM worship_live_sessions WHERE is_live=1 AND song_id IS NOT NULL))");
      }
      if(table==="worship_songs"&&!hasAny(permissionsOf(auth.appMeta),["hub_song_library","hub_add_song","hub_setlist","hub_live_session","presenter_song_library","presenter_add_song","presenter_song_presentation"])){
        // Keep the ordinary joiner restriction, while allowing only songs attached to dates explicitly shared with this account.
        filterSql.push("(title='__app_logo__' OR id IN (SELECT song_id FROM worship_playlist_songs WHERE playlist_id IN (SELECT playlist_id FROM worship_live_sessions WHERE is_live=1)) OR id IN (SELECT song_id FROM worship_live_sessions WHERE is_live=1 AND song_id IS NOT NULL)"+(serviceRead?" OR id IN (SELECT song_id FROM worship_playlist_songs WHERE playlist_id IN ("+shareCte+" SELECT playlist_id FROM reachable WHERE user_id=?))":"")+")");
        if(serviceRead)values.push(auth.row.user_id);
      }
      if(table==="worship_playlists"){
        filterSql.push("(created_by=? OR id IN (SELECT playlist_id FROM worship_live_sessions WHERE is_live=1)"+(serviceRead?" OR id IN ("+shareCte+" SELECT playlist_id FROM reachable WHERE user_id=?)":"")+")");
        values.push(auth.row.user_id);if(serviceRead)values.push(auth.row.user_id);
      }
      if(table==="worship_playlist_songs"){
        filterSql.push("(playlist_id IN (SELECT id FROM worship_playlists WHERE created_by=?) OR playlist_id IN (SELECT playlist_id FROM worship_live_sessions WHERE is_live=1)"+(serviceRead?" OR playlist_id IN ("+shareCte+" SELECT playlist_id FROM reachable WHERE user_id=?)":"")+")");
        values.push(auth.row.user_id);if(serviceRead)values.push(auth.row.user_id);
      }
      if(table==="worship_playlist_shares"){
        filterSql.push("(playlist_id IN (SELECT id FROM worship_playlists WHERE created_by=? OR id IN ("+shareCte+" SELECT playlist_id FROM reachable WHERE user_id=?)))");
        values.push(auth.row.user_id,auth.row.user_id);
      }
    }
    const where=filterSql.length?" WHERE "+filterSql.join(" AND "):"";
    let rows:Record<string,unknown>[]=[];
    if(op==="select"){
      const columns=body.columns==="*"||!body.columns?"*":String(body.columns).split(",").map((x:string)=>safeIdentifier(x.trim(),allowed)).join(",");
      const orders=Array.isArray(body.orders)?body.orders.map((x:any)=>safeIdentifier(String(x.column),allowed)+(x.ascending===false?" DESC":" ASC")).join(", "):"";
      const limit=body.range?Math.max(0,Number(body.range[1])-Number(body.range[0])+1):body.limit;
      const offset=body.range?Math.max(0,Number(body.range[0])):0;
      const sql="SELECT "+columns+" FROM "+safeIdentifier(table,[table])+where+(orders?" ORDER BY "+orders:"")+(limit!==null&&limit!==undefined?" LIMIT "+Math.max(0,Math.min(5000,Number(limit)||0)):"")+(offset?" OFFSET "+offset:"");
      const result=await env.DB.prepare(sql).bind(...values).all<Record<string,unknown>>();
      rows=result.results||[];
    }else if(op==="insert"||op==="upsert"){
      const records=Array.isArray(payload)?payload:[payload];
      if(!records.length||records.some((x:any)=>!x||typeof x!=="object"||Array.isArray(x)))throw new Error("Invalid insert payload.");
      const insertedIds:string[]=[];
      for(const sourceRecord of records){
        const record={...sourceRecord};
        if(table==="worship_playlist_shares"){
          const playlistId=String(record.playlist_id||"");
          const targetName=String(record.shared_with_username||"").trim();
          if(!playlistId||!targetName)throw new Error("Choose a Service Date and an account username.");
          const target=await env.DB.prepare("SELECT a.user_id,a.username,a.username_key,a.nickname,a.status,u.raw_app_meta_data FROM worship_accounts a JOIN auth_users u ON u.id=a.user_id WHERE a.username_key=? LIMIT 1").bind(norm(targetName)).first<{user_id:string;username:string;username_key:string;nickname:string|null;status:string;raw_app_meta_data:string}>();
          if(!target||target.status!=="active")throw new Error("That account was not found or is not active.");
          if(target.user_id===auth?.row.user_id)throw new Error("You already have access to your own Service Date.");
          const targetPermissions=permissionsOf(parse<Record<string,unknown>>(target.raw_app_meta_data,{}));
          if(!hasAny(targetPermissions,["presenter_service_order","presenter_add_service_date","presenter_edit_service_date"]))throw new Error("That account must first be granted Service Order permission by the Super Admin.");
          const existing=await env.DB.prepare("SELECT 1 AS ok FROM worship_playlist_shares WHERE playlist_id=? AND shared_with_user_id=? LIMIT 1").bind(playlistId,target.user_id).first();
          if(existing)throw new Error("That account already has access to this Service Date.");
          record.id=crypto.randomUUID();record.playlist_id=playlistId;record.shared_with_user_id=target.user_id;record.shared_with_username=target.username;record.shared_with_nickname=target.nickname||null;record.shared_by_user_id=auth!.row.user_id;record.shared_by_username=auth!.row.username;record.created_at=now();
        }
        // Supabase supplied these defaults for live sessions. D1 does not, so
        // preserve the same insert contract for the unchanged Presenter client.
        if(table==="worship_live_sessions"){
          if(!record.id)record.id=crypto.randomUUID();
          if(!record.created_at)record.created_at=now();
          if(!record.updated_at)record.updated_at=record.created_at;
          insertedIds.push(String(record.id));
        }
        if(table==="worship_songs"){
          // Supabase generated UUIDs and timestamps for new song rows.
          // D1 has no equivalent defaults in this imported schema.
          if(!record.id)record.id=crypto.randomUUID();
          if(!record.created_at)record.created_at=now();
          if(!record.updated_at)record.updated_at=record.created_at;
        }
        if(table==="worship_playlists"){
          // Preserve the legacy Supabase insert defaults for Service Dates.
          if(!record.id)record.id=crypto.randomUUID();
          if(!record.created_at)record.created_at=now();
        }
        // Supabase supplied created_at for uploaded presentation assets.
        // D1 has no implicit default in the migrated production schema.
        if(table==="worship_presentation_assets"){
          if(!record.id)record.id=crypto.randomUUID();
          if(!record.created_at)record.created_at=now();
        }
        if(table==="worship_playlist_songs"){
          // Every song-to-Service-Date link needs its own stable row ID.
          if(!record.id)record.id=crypto.randomUUID();
        }
        const keys=Object.keys(record);
        if(!keys.length)throw new Error("Empty insert payload.");
        const cols=keys.map(k=>safeIdentifier(k,allowed)).join(",");
        const vals=keys.map(()=>"?").join(",");
        const binds=keys.map(k=>JSON_FIELDS[table]?.includes(k)&&typeof record[k]!=="string"?JSON.stringify(record[k]):record[k]);
        const sql="INSERT "+(op==="upsert"?"OR REPLACE ":"")+"INTO "+safeIdentifier(table,[table])+" ("+cols+") VALUES ("+vals+")";
        await env.DB.prepare(sql).bind(...binds).run();
      }
      if(body.returning){
        if(table==="worship_live_sessions"&&insertedIds.length){
          const placeholders=insertedIds.map(()=>"?").join(",");
          const result=await env.DB.prepare("SELECT * FROM worship_live_sessions WHERE id IN ("+placeholders+")").bind(...insertedIds).all<Record<string,unknown>>();
          rows=result.results||[];
        }else{
          const result=await env.DB.prepare("SELECT * FROM "+safeIdentifier(table,[table])+" ORDER BY rowid DESC LIMIT "+records.length).all<Record<string,unknown>>();
          rows=result.results||[];
        }
      }
    }else if(op==="update"){
      if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error("Invalid update payload.");
      const keys=Object.keys(payload);if(!keys.length)throw new Error("Empty update payload.");
      const sets=keys.map(k=>safeIdentifier(k,allowed)+"=?").join(",");
      const binds=keys.map(k=>JSON_FIELDS[table]?.includes(k)&&typeof payload[k]!=="string"?JSON.stringify(payload[k]):payload[k]);
      const result=await env.DB.prepare("UPDATE "+safeIdentifier(table,[table])+" SET "+sets+where+(body.returning?" RETURNING *":"")).bind(...binds,...values).all<Record<string,unknown>>();
      rows=result.results||[];
    }else if(op==="delete"){
      const result=await env.DB.prepare("DELETE FROM "+safeIdentifier(table,[table])+where+(body.returning?" RETURNING *":"")).bind(...values).all<Record<string,unknown>>();
      rows=result.results||[];
    }
    return reply({data:rows.map(x=>parseRow(table,x)),error:null});
  }catch(e){return reply({error:e instanceof Error?e.message:"Database request failed."},400);}
}

async function migrationAction(req:Request,env:Env){
  await requireSuperAdmin(req,env);
  if(!env.R2)return reply({error:"Cloudflare R2 binding is not configured."},503);
  const expectedResult=await env.DB.prepare("SELECT bucket_id,object_name,size_bytes FROM migration_storage_manifest ORDER BY bucket_id,object_name").all<{bucket_id:string;object_name:string;size_bytes:number}>();
  const expected=expectedResult.results||[];
  const actual=new Map<string,number>();
  for(const bucket of ["worship-backdrops","church-branding"]){
    const list=await env.R2.list({prefix:bucket+"/",limit:1000});
    for(const object of list.objects||[])actual.set(object.key,object.size);
    if(list.truncated)return reply({error:"R2 object listing is truncated; increase the verification page size before continuing."},500);
  }
  let missing=0,sizeMismatch=0,expectedBytes=0,actualBytes=0;
  const matched:D1PreparedStatement[]=[];
  const expectedKeys=new Set<string>();
  for(const item of expected){
    const key=item.bucket_id+"/"+item.object_name;
    expectedKeys.add(key);expectedBytes+=Number(item.size_bytes)||0;
    if(!actual.has(key)){missing++;continue;}
    const size=actual.get(key)||0;actualBytes+=size;
    if(size!==Number(item.size_bytes)){sizeMismatch++;continue;}
    matched.push(env.DB.prepare("UPDATE migration_storage_manifest SET transferred=1 WHERE bucket_id=? AND object_name=?").bind(item.bucket_id,item.object_name));
  }
  let extra=0;
  for(const [key,size] of actual){actualBytes+=expectedKeys.has(key)?0:size;if(!expectedKeys.has(key))extra++;}
  if(matched.length)await env.DB.batch(matched);
  return reply({expected:expected.length,actual:actual.size,missing,extra,sizeMismatch,expectedBytes,actualBytes,verified:missing===0&&extra===0&&sizeMismatch===0});
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "https://jtnaanbulacan.github.io";
    const ownOrigin = new URL(req.url).origin;
    if (req.method === "OPTIONS") return reply({}, 204, origin===ownOrigin?ownOrigin:allowed);
    if (origin && origin !== allowed && origin !== ownOrigin) return reply({ error: "Origin not allowed." }, 403, allowed);
    try {
      const url = new URL(req.url);
      if (url.pathname === "/health" && req.method === "GET") return reply({status:"ok",service:"jtnaan-cloudflare-api"});
      if (url.pathname === "/migration-upload" && req.method === "GET") return new Response(MIGRATION_UPLOAD_PAGE,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
      if (url.pathname === "/api/migration/verify-media" && req.method === "POST") return await migrationAction(req,env);
      if (url.pathname.startsWith("/api/storage/")) return await storageAction(req, env, url);
      if (url.pathname.startsWith("/api/realtime/")) return await realtimeAction(req, env, url);
      if (req.method === "GET" && env.ASSETS) return await env.ASSETS.fetch(req);
      if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, allowed);
      if (url.pathname === "/api/auth") return await authAction(req, env);
      if (url.pathname === "/api/data") return await dataAction(req, env);
      if (url.pathname === "/api/access") return await accessAction(req, env);
      return reply({ error: "Not found." }, 404, allowed);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected server error.";
      const status = /sign in|session|disabled|Super Admin|Only the existing/i.test(message) ? 403 : 500;
      return reply({ error: message }, status, allowed);
    }
  }
};
