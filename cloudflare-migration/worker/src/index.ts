import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";

interface Env {
  DB: D1Database;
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
const reply = (body: unknown, status = 200, origin = "https://jtnaanbulacan.github.io") => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS", "Vary": "Origin" }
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
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return "JT-" + [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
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
  const issued = Math.floor(Date.now() / 1000);
  const access = await new SignJWT({ role: "authenticated", app_metadata: appMeta, user_metadata: userMeta })
    .setProtectedHeader({ alg: "HS256" }).setSubject(row.user_id).setIssuedAt(issued).setExpirationTime("15m").sign(secret(env));
  const refresh = crypto.randomUUID() + "." + crypto.randomUUID();
  const refreshHash = await digest(refresh);
  const created = now();
  await env.DB.prepare("INSERT INTO auth_refresh_sessions (id,user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)")
    .bind(crypto.randomUUID(), row.user_id, refreshHash, new Date(Date.now() + 30 * 86400000).toISOString(), created).run();
  return { access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: 900,
    expires_at: issued + 900, user: userObject(row, appMeta, userMeta) };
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
  if (auth.row.role !== "super_admin" || auth.row.username_key !== "admin@mart") throw new Error("Only the existing Admin@Mart Super Admin account can manage registered accounts.");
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
    return reply({ session, user: { id: row.user_id, username: row.username, role: row.role, must_change_password: appMeta.must_change_password === true } });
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
    const nickname = body.nickname === undefined ? undefined : String(body.nickname).trim();
    const nextUsername = body.newUsername === undefined ? undefined : String(body.newUsername).trim();
    const currentPassword = String(body.currentPassword || ""), newPassword = String(body.newPassword || "");
    if (nickname !== undefined && nickname.length > 40) return reply({ error: "Nickname must be 40 characters or fewer." }, 400);
    if (nextUsername !== undefined && !validUsername(nextUsername)) return reply({ error: "Username must be 3–32 characters and use letters, numbers, @, dot, _ or -." }, 400);
    if (newPassword && (newPassword.length < 8 || newPassword.length > 128)) return reply({ error: "New password must be 8–128 characters." }, 400);
    if (newPassword && !currentPassword) return reply({ error: "Enter your current password to change it." }, 400);
    if (nickname === undefined && nextUsername === undefined && !newPassword) return reply({ error: "No account changes were supplied." }, 400);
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
  return reply({ error: "Unknown action." }, 400);
}
async function accessAction(req: Request, env: Env) {
  const caller = await requireSuperAdmin(req, env);
  const body = await req.json() as Record<string, unknown>;
  const action = String(body.action || "");
  if (action === "initialize_permissions_v2") {
    const members = await env.DB.prepare("SELECT user_id FROM worship_accounts WHERE role<>'super_admin'").all<{user_id:string}>();
    let reset = 0;
    for (const member of members.results || []) {
      const row = await env.DB.prepare("SELECT raw_app_meta_data FROM auth_users WHERE id=?").bind(member.user_id).first<{raw_app_meta_data:string}>();
      const meta = parse<Record<string, unknown>>(row?.raw_app_meta_data, {});
      if (Number(meta.permission_schema_version || 0) >= 2) continue;
      meta.permissions = [];
      meta.permission_schema_version = 2;
      await env.DB.batch([
        env.DB.prepare("UPDATE auth_users SET raw_app_meta_data=?,updated_at=? WHERE id=?").bind(JSON.stringify(meta), now(), member.user_id),
        env.DB.prepare("UPDATE worship_accounts SET sections='[]' WHERE user_id=?").bind(member.user_id)
      ]);
      reset++;
    }
    return reply({ ok: true, reset, schemaVersion: 2 });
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
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "https://jtnaanbulacan.github.io";
    if (req.method === "OPTIONS") return reply({}, 204, allowed);
    if (origin && origin !== allowed) return reply({ error: "Origin not allowed." }, 403, allowed);
    try {
      const url = new URL(req.url);
      if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, allowed);
      if (url.pathname === "/api/auth") return await authAction(req, env);
      if (url.pathname === "/api/access") return await accessAction(req, env);
      return reply({ error: "Not found." }, 404, allowed);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected server error.";
      const status = /sign in|session|disabled|Super Admin|Only the existing/i.test(message) ? 403 : 500;
      return reply({ error: message }, status, allowed);
    }
  }
};
