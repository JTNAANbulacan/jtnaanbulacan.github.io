import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const URL = Deno.env.get("SUPABASE_URL")!;
const SECRET = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default;
const admin = createClient(URL, SECRET, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  "Access-Control-Allow-Origin": "https://jtnaanbulacan.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const isAdminMartUsername = (account: { username?: string | null; username_key?: string | null }) =>
  String(account.username_key || "").trim().toLowerCase() === "admin@mart" || String(account.username || "").trim().toLowerCase() === "admin@mart";
const ALLOWED = new Set([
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
  "presenter_edit_service_flow",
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

async function requireSuperAdmin(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new Error("Sign in as Super Admin first.");
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) throw new Error("Your session is invalid. Please sign in again.");
  const { data: account, error } = await admin.from("worship_accounts")
    .select("user_id,username,username_key,role,status")
    .eq("user_id", authData.user.id).maybeSingle();
  if (error || !account || account.status !== "active" || !isAdminMartUsername(account)) {
    throw new Error("Only the existing Admin@Mart Super Admin account can manage registered accounts.");
  }
  return authData.user;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  try {
    const caller = await requireSuperAdmin(req);
    const body = await req.json();
    const action = String(body.action || "");
    if (action === "initialize_permissions_v2") {
      const { data: members, error: membersError } = await admin.from("worship_accounts")
        .select("user_id,role").neq("role", "super_admin");
      if (membersError) return reply({ error: "Could not load registered accounts: " + membersError.message }, 500);
      let reset = 0;
      for (const member of members || []) {
        const { data: authTarget, error: authError } = await admin.auth.admin.getUserById(member.user_id);
        if (authError || !authTarget.user) continue;
        const meta = authTarget.user.app_metadata || {};
        if (Number(meta.permission_schema_version || 0) >= 2) continue;
        const { error: authUpdateError } = await admin.auth.admin.updateUserById(member.user_id, {
          app_metadata: { ...meta, permissions: [], permission_schema_version: 2 }
        });
        if (authUpdateError) return reply({ error: "Could not reset permissions for a registered account: " + authUpdateError.message }, 500);
        const { error: rowError } = await admin.from("worship_accounts").update({ sections: [] }).eq("user_id", member.user_id);
        if (rowError) {
          await admin.auth.admin.updateUserById(member.user_id, { app_metadata: meta });
          return reply({ error: "Could not synchronize account permissions; the previous authentication permissions were restored: " + rowError.message }, 500);
        }
        reset++;
      }
      return reply({ ok: true, reset, schemaVersion: 2 });
    }
    if (action === "update_permissions") {
      const targetId = String(body.targetUserId || "");
      if (!/^[0-9a-f-]{36}$/i.test(targetId) || targetId === caller.id) return reply({ error: "Choose a valid member account." }, 400);
      if (!Array.isArray(body.permissions) || body.permissions.some((x: unknown) => typeof x !== "string" || !ALLOWED.has(x))) {
        return reply({ error: "The permission list contains an unsupported permission." }, 400);
      }
      const permissions = [...new Set(body.permissions as string[])];
      const { data: target, error: targetError } = await admin.from("worship_accounts")
        .select("user_id,username,username_key,role,status,sections")
        .eq("user_id", targetId).maybeSingle();
      if (targetError || !target || target.role === "super_admin" || target.username_key === "admin@mart") {
        return reply({ error: "The selected member account cannot be changed." }, 404);
      }
      const { data: authTarget, error: authTargetError } = await admin.auth.admin.getUserById(targetId);
      if (authTargetError || !authTarget.user) return reply({ error: "Could not locate the member authentication account." }, 404);
      const previousMeta = authTarget.user.app_metadata || {};
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(targetId, {
        app_metadata: { ...previousMeta, permissions, permission_schema_version: 2 }
      });
      if (authUpdateError) return reply({ error: "Could not update authentication permissions: " + authUpdateError.message }, 400);
      const { error: accountUpdateError } = await admin.from("worship_accounts")
        .update({ sections: permissions }).eq("user_id", targetId);
      if (accountUpdateError) {
        await admin.auth.admin.updateUserById(targetId, { app_metadata: previousMeta });
        return reply({ error: "Could not save account permissions. Authentication metadata was restored." }, 500);
      }
      return reply({ ok: true, targetUserId: targetId, permissions, updatedBy: caller.id });
    }
    if (action === "update_nickname") {
      const targetId = String(body.targetUserId || "");
      const nickname = String(body.nickname || "").trim();
      if (!/^[0-9a-f-]{36}$/i.test(targetId) || targetId === caller.id || nickname.length > 40) {
        return reply({ error: "Choose a valid member and a nickname of 40 characters or fewer." }, 400);
      }
      const { data: target, error: targetError } = await admin.from("worship_accounts")
        .select("user_id,username,username_key,role").eq("user_id", targetId).maybeSingle();
      if (targetError || !target || target.role === "super_admin" || target.username_key === "admin@mart") {
        return reply({ error: "The selected account cannot be edited." }, 404);
      }
      const { data: authTarget, error: authTargetError } = await admin.auth.admin.getUserById(targetId);
      if (authTargetError || !authTarget.user) return reply({ error: "Could not locate the member authentication account." }, 404);
      const metadata = { ...(authTarget.user.user_metadata || {}), nickname };
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(targetId, { user_metadata: metadata });
      if (authUpdateError) return reply({ error: authUpdateError.message }, 400);
      const { error: accountUpdateError } = await admin.from("worship_accounts")
        .update({ nickname: nickname || null }).eq("user_id", targetId);
      if (accountUpdateError) {
        await admin.auth.admin.updateUserById(targetId, { user_metadata: authTarget.user.user_metadata || {} });
        return reply({ error: "Could not save the nickname. The previous profile metadata was restored." }, 500);
      }
      return reply({ ok: true, targetUserId: targetId, nickname });
    }
    return reply({ error: "Unknown action." }, 400);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "Unexpected server error." }, 403);
  }
});