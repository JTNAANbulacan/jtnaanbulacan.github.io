import { randomBytes } from "node:crypto";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const workerUrl = "https://jtnaan-cloudflare-api-staging.raldmcihomes01.workers.dev";
if (!accountId || !apiToken) throw new Error("Cloudflare staging secrets are not configured.");

const headers = { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" };
const accountUrl = "https://api.cloudflare.com/client/v4/accounts/" + accountId;
const list = await fetch(accountUrl + "/d1/database", { headers });
const listJson = await list.json();
if (!list.ok || listJson.success !== true) throw new Error("Could not locate staging D1.");
const db = (listJson.result || []).find(x => x.name === "jtnaan-worship-staging");
if (!db?.uuid) throw new Error("Staging D1 not found.");
async function d1(sql, params = []) {
  const r = await fetch(accountUrl + "/d1/database/" + db.uuid + "/query", {
    method: "POST", headers, body: JSON.stringify({ sql, params })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false || j.result?.some(x => x.success === false)) throw new Error("Staging D1 operation failed.");
  return j;
}
async function call(path, options = {}) {
  const r = await fetch(workerUrl + path, options);
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}
const password = "Smoke-" + randomBytes(16).toString("hex") + "!aA9";
const username = "staging-smoke-" + randomBytes(5).toString("hex");
let userId = null;
let refreshToken = null;
let accessToken = null;
const objectPath = "migration-smoke/" + username + ".txt";
let uploaded = false;

try {
  const health = await call("/health");
  if (health.status !== 200 || health.data.status !== "ok") throw new Error("Worker health check failed.");
  console.log("Worker health: passed");
  const uploadPage = await fetch(workerUrl + "/migration-upload");
  const uploadHtml = await uploadPage.text();
  if (!uploadPage.ok || !uploadHtml.includes("JTNAAN Media Migration") || !uploadHtml.includes("webkitdirectory")) throw new Error("Admin media uploader page did not load correctly.");
  console.log("Admin-only media uploader page: passed");
  for (const route of ["/worship-team-hub/portal/","/worship-team-hub/","/presenter/","/cloudflare-migration/client/supabase-compat.js"]) {
    const page = await fetch(workerUrl + route);
    if (!page.ok) throw new Error("Staging app asset failed: " + route + " (HTTP " + page.status + ")");
  }
  console.log("Portal, Worship Hub, Presenter and shared adapter static assets: passed");

  const registration = await call("/api/auth", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "register", username, password })
  });
  if (registration.status !== 200 || registration.data.ok !== true) throw new Error("Synthetic registration failed: " + (registration.data.error || registration.status));
  console.log("Registration: passed");

  const login = await call("/api/auth", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "login", username, password })
  });
  if (login.status !== 200 || !login.data.session?.access_token) throw new Error("Synthetic login failed: " + (login.data.error || login.status));
  userId = login.data.user.id;
  refreshToken = login.data.session.refresh_token;
  let token = login.data.session.access_token;
  accessToken = token;
  console.log("Bcrypt password verification and login: passed");

  const denied = await call("/api/access", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ action: "initialize_permissions_v2" })
  });
  if (denied.status !== 403) throw new Error("Member was not correctly denied Super Admin access.");
  console.log("Super Admin boundary: passed");

  const meta = JSON.stringify({ role:"member", status:"active", must_change_password:false, permissions:["hub_song_library","hub_live_session","presenter_background_media"], permission_schema_version:2 });
  await d1("UPDATE auth_users SET raw_app_meta_data=? WHERE id=?", [meta, userId]);
  await d1("UPDATE worship_accounts SET sections=? WHERE user_id=?", [JSON.stringify(["hub_song_library","hub_live_session","presenter_background_media"]), userId]);

  const refresh = await call("/api/auth", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "refresh", refresh_token: refreshToken })
  });
  if (refresh.status !== 200 || !refresh.data.session?.access_token) throw new Error("Refresh token flow failed.");
  token = refresh.data.session.access_token;
  accessToken = token;
  refreshToken = refresh.data.session.refresh_token;
  console.log("Session refresh: passed");

  const songs = await call("/api/data", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ schema:"public", table:"worship_songs", operation:"select", columns:"id,title", filters:[], orders:[{column:"title",ascending:true}], limit:1 })
  });
  if (songs.status !== 200 || !Array.isArray(songs.data.data) || songs.data.data.length !== 1) throw new Error("Authorized song-library read failed.");
  console.log("D1 data API and permission-gated song read: passed");

  const startedAt = new Date().toISOString();
  const createdSession = await call("/api/data", {
    method:"POST", headers:{ "Content-Type":"application/json", Authorization:"Bearer "+token },
    body:JSON.stringify({schema:"public",table:"worship_live_sessions",operation:"insert",payload:{
      controller_user_id:userId,updated_by:userId,is_live:true,session_code:"SMK"+randomBytes(4).toString("hex").toUpperCase(),
      scroll_position:0,annotations:[],song_index:0,transpose:0,
      presentation_state:{session_timer_started_at:startedAt}
    },returning:true})
  });
  const sessionRow = createdSession.data?.data?.[0];
  if(createdSession.status!==200||!sessionRow?.id||!sessionRow?.created_at||sessionRow.controller_user_id!==userId||!sessionRow.is_live)
    throw new Error("Live session creation/default values failed: "+(createdSession.data?.error||createdSession.status));
  const endedAt = new Date().toISOString();
  const endedSession = await call("/api/data", {
    method:"POST", headers:{ "Content-Type":"application/json", Authorization:"Bearer "+token },
    body:JSON.stringify({schema:"public",table:"worship_live_sessions",operation:"update",filters:[{column:"id",op:"eq",value:sessionRow.id}],payload:{
      is_live:false,controller_user_id:null,updated_by:userId,updated_at:endedAt,
      presentation_state:{session_timer_started_at:startedAt,session_timer_ended_at:endedAt}
    }})
  });
  if(endedSession.status!==200)throw new Error("Live session end update failed: "+(endedSession.data?.error||endedSession.status));
  const endedCheck=await call("/api/data", {
    method:"POST",headers:{ "Content-Type":"application/json",Authorization:"Bearer "+token },
    body:JSON.stringify({schema:"public",table:"worship_live_sessions",operation:"select",columns:"id,is_live",filters:[{column:"id",op:"eq",value:sessionRow.id}],limit:1})
  });
  if(endedCheck.status!==200||endedCheck.data.data?.[0]?.is_live!==false)throw new Error("Live session end state did not persist.");
  await d1("DELETE FROM worship_live_sessions WHERE id=?", [sessionRow.id]);
  console.log("Live session create, generated ID/timestamps, and end-session update: passed");

  const upload = await call("/api/storage/worship-backdrops/" + objectPath.split("/").map(encodeURIComponent).join("/"), {
    method: "PUT",
    headers: { Authorization:"Bearer "+token, "X-Content-Type":"text/plain", "X-Upsert":"false" },
    body: "JTNAAN staging storage smoke test"
  });
  if (upload.status !== 200) throw new Error("R2 upload failed: " + (upload.data.error || upload.status));
  uploaded = true;
  const download = await fetch(workerUrl + "/api/storage/worship-backdrops/" + objectPath.split("/").map(encodeURIComponent).join("/"));
  const text = await download.text();
  if (!download.ok || text !== "JTNAAN staging storage smoke test") throw new Error("R2 public object read failed.");
  console.log("R2 upload and object read: passed");

  const broadcast = await call("/api/realtime/broadcast", {
    method:"POST", headers:{ "Content-Type":"application/json", Authorization:"Bearer "+token },
    body:JSON.stringify({channel:"staging-smoke",payload:{event:"test",value:1}})
  });
  if (broadcast.status !== 200) throw new Error("Realtime broadcast write failed.");
  const broadcastRead = await call("/api/realtime/broadcast?channel=staging-smoke&since=0", {
    headers:{ Authorization:"Bearer "+token }
  });
  if (broadcastRead.status !== 200 || !broadcastRead.data.data?.length) throw new Error("Realtime broadcast read failed.");
  console.log("Realtime broadcast: passed");

  const presence = await call("/api/realtime/presence", {
    method:"POST", headers:{ "Content-Type":"application/json", Authorization:"Bearer "+token },
    body:JSON.stringify({channel:"staging-smoke",state:{at:Date.now()}})
  });
  const presenceRead = await call("/api/realtime/presence?channel=staging-smoke", {
    headers:{ Authorization:"Bearer "+token }
  });
  if (presence.status !== 200 || presenceRead.status !== 200 || !presenceRead.data.data?.[userId]) throw new Error("Realtime presence failed.");
  console.log("Realtime presence: passed");

  const logout = await call("/api/auth", {
    method:"POST", headers:{ "Content-Type":"application/json" },
    body:JSON.stringify({action:"logout",refresh_token:refreshToken})
  });
  if (logout.status !== 200) throw new Error("Logout failed.");
  console.log("Logout: passed");
  console.log("STAGING_SMOKE_TESTS_PASSED");
} finally {
  if (uploaded) {
    await call("/api/storage/remove", {
      method:"POST", headers:{ "Content-Type":"application/json", Authorization:"Bearer "+accessToken },
      body:JSON.stringify({bucket:"worship-backdrops",paths:[objectPath]})
    }).catch(()=>{});
  }
  if (userId) {
    await d1("DELETE FROM auth_refresh_sessions WHERE user_id=?", [userId]).catch(()=>{});
    await d1("DELETE FROM worship_accounts WHERE user_id=?", [userId]).catch(()=>{});
    await d1("DELETE FROM auth_users WHERE id=?", [userId]).catch(()=>{});
  }
}