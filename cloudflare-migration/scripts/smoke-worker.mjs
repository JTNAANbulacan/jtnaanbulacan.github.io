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
let password = "Smoke-" + randomBytes(16).toString("hex") + "!aA9";
const username = "staging-smoke-" + randomBytes(5).toString("hex");
let userId = null;
let refreshToken = null;
let accessToken = null;
const imagePath = "migration-smoke/" + username + ".png";
const videoPath = "migration-smoke/" + username + ".mp4";
let uploaded = false;
let testSongId = null;
let testPlaylistId = null;
let testLinkId = null;

try {
  const health = await call("/health");
  if (health.status !== 200 || health.data.status !== "ok") throw new Error("Worker health check failed.");
  console.log("Worker health: passed (current deployed staging build)");
  const preflight = await fetch(workerUrl + "/api/storage/worship-backdrops/preflight-test", { method:"OPTIONS", headers:{ Origin:"https://jtnaanbulacan.github.io", "Access-Control-Request-Method":"PUT", "Access-Control-Request-Headers":"authorization,x-content-type,x-upsert" } });
  const allowedHeaders = preflight.headers.get("Access-Control-Allow-Headers") || "";
  if (preflight.status !== 204 || !allowedHeaders.includes("x-content-type") || !allowedHeaders.includes("x-upsert")) throw new Error("Browser R2 upload CORS preflight failed.");
  console.log("Browser R2 upload CORS preflight: passed");
  const uploadPage = await fetch(workerUrl + "/migration-upload");
  const uploadHtml = await uploadPage.text();
  if (!uploadPage.ok || !uploadHtml.includes("JTNAAN Media Migration") || !uploadHtml.includes("webkitdirectory")) throw new Error("Admin media uploader page did not load correctly.");
  console.log("Admin-only media uploader page: passed");
  for (const route of ["/worship-team-hub/portal/","/worship-team-hub/","/presenter/","/cloudflare-migration/client/supabase-compat.js"]) {
    const page = await fetch(workerUrl + route);
    if (!page.ok) throw new Error("Staging app asset failed: " + route + " (HTTP " + page.status + ")");
  }
  console.log("Portal, Worship Hub, Presenter and shared adapter static assets: passed");
  const hubHtml=await (await fetch(workerUrl+"/worship-team-hub/")).text();
  const presenterHtml=await (await fetch(workerUrl+"/presenter/")).text();
  const checks=[
    ["Hub Add New Song","worship_songs').insert({title"],
    ["Hub Add New Song to playlist","worship_playlist_songs').insert({playlist_id"],
    ["Presenter add song reload confirmation","refreshPlaylistLinks(playlistId)"],
    ["Presenter background state","backdrop:bg||null"],
    ["Song background selection","backdrop:songBackdrop"],
    ["Audience slide selection","Number(st.slide_index)||0"],
    ["Vocalist lyrics-only display","singer-view #lyrics .chord{display:none!important}"],
    ["Instrumentalist slide follow","function wxFollowSlide(sectionIndex,slideIndex)"]
  ];
  const ui=hubHtml+"\\n"+presenterHtml;
  for(const [name,needle] of checks)if(!ui.includes(needle))throw new Error("Missing UI flow: "+name);
  console.log("Song creation, playlist add, background, audience lyrics and instrument/vocal sync UI contracts: passed");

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

  const imagePermissions = ["hub_song_library","hub_live_session","hub_setlist","presenter_song_library","presenter_add_song","presenter_edit_song_lyrics","presenter_add_service_date","presenter_edit_service_date","presenter_delete_service_date","presenter_add_service_songs","presenter_arrange_service_songs","presenter_remove_service_songs","presenter_service_order","presenter_add_custom_service_flow","presenter_edit_service_flow_title","presenter_delete_service_flow","presenter_upload_background_images","presenter_delete_backgrounds"];
  const meta = JSON.stringify({ role:"member", status:"active", must_change_password:false, permissions:imagePermissions, permission_schema_version:2 });
  await d1("UPDATE auth_users SET raw_app_meta_data=? WHERE id=?", [meta, userId]);
  await d1("UPDATE worship_accounts SET sections=? WHERE user_id=?", [JSON.stringify(imagePermissions), userId]);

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
  if (songs.status !== 200 || !Array.isArray(songs.data.data)) throw new Error("Authorized song-library read failed.");
  console.log("D1 data API and permission-gated song read: passed");

  // Prove the granular Presenter Song Library grant works by itself.
  const soloSongMeta=JSON.stringify({role:"member",status:"active",must_change_password:false,permissions:["presenter_song_library"],permission_schema_version:2});
  await d1("UPDATE auth_users SET raw_app_meta_data=? WHERE id=?",[soloSongMeta,userId]);
  await d1("UPDATE worship_accounts SET sections=? WHERE user_id=?",[JSON.stringify(["presenter_song_library"]),userId]);
  const soloRefresh=await call("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"refresh",refresh_token:refreshToken})});
  if(soloRefresh.status!==200||!soloRefresh.data.session?.access_token)throw new Error("Presenter Song Library-only session refresh failed.");
  token=soloRefresh.data.session.access_token;accessToken=token;refreshToken=soloRefresh.data.session.refresh_token;
  const soloSongRead=await call("/api/data",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_songs",operation:"select",columns:"id,title",filters:[],limit:1})});
  if(soloSongRead.status!==200||!Array.isArray(soloSongRead.data.data))throw new Error("Presenter Song Library permission did not independently authorize song reads.");
  const restoreMeta=JSON.stringify({role:"member",status:"active",must_change_password:false,permissions:imagePermissions,permission_schema_version:2});
  await d1("UPDATE auth_users SET raw_app_meta_data=? WHERE id=?",[restoreMeta,userId]);
  await d1("UPDATE worship_accounts SET sections=? WHERE user_id=?",[JSON.stringify(imagePermissions),userId]);
  const restoreRefresh=await call("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"refresh",refresh_token:refreshToken})});
  if(restoreRefresh.status!==200||!restoreRefresh.data.session?.access_token)throw new Error("Staging smoke permissions could not be restored.");
  token=restoreRefresh.data.session.access_token;accessToken=token;refreshToken=restoreRefresh.data.session.refresh_token;
  console.log("Presenter Song Library-only permission: passed");

  // Exercise CRUD and unfiltered reads using only synthetic staging records.
  testSongId = randomBytes(16).toString("hex");
  testPlaylistId = randomBytes(16).toString("hex");
  testLinkId = randomBytes(16).toString("hex");
  const testNow = new Date().toISOString();
  const songCreate = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_songs",operation:"insert",payload:{id:testSongId,title:"__STAGING_SMOKE_ONLY__",artist:"Smoke Test",original_key:"C",lyrics_chords:"Verse 1\\nSmoke test lyrics",created_by:userId,created_at:testNow,updated_at:testNow}})});
  if(songCreate.status!==200)throw new Error("Synthetic song insert failed: "+(songCreate.data.error||songCreate.status));
  const songUpdate = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_songs",operation:"update",filters:[{column:"id",op:"eq",value:testSongId}],payload:{lyrics_chords:"Updated smoke test lyrics",updated_at:new Date().toISOString()}})});
  if(songUpdate.status!==200)throw new Error("Synthetic song lyrics update failed: "+(songUpdate.data.error||songUpdate.status));
  const songReadback=await call("/api/data",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_songs",operation:"select",columns:"id,title,lyrics_chords,original_key",filters:[{column:"id",op:"eq",value:testSongId}],limit:1})});
  const savedSong=songReadback.data.data?.[0];
  if(songReadback.status!==200||savedSong?.title!=="__STAGING_SMOKE_ONLY__"||savedSong?.lyrics_chords!=="Updated smoke test lyrics"||savedSong?.original_key!=="C")throw new Error("Song title/key/lyrics readback did not match the saved values.");

  const playlistCreate = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlists",operation:"insert",payload:{id:testPlaylistId,name:"__STAGING_SMOKE_ONLY__",description:"Synthetic test only",event_date:"2099-01-01",created_by:userId,created_at:testNow}})});
  if(playlistCreate.status!==200)throw new Error("Synthetic Service Date insert failed: "+(playlistCreate.data.error||playlistCreate.status));
  const playlistUpdate = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlists",operation:"update",filters:[{column:"id",op:"eq",value:testPlaylistId}],payload:{name:"__STAGING_SMOKE_EDITED__"}})});
  if(playlistUpdate.status!==200)throw new Error("Synthetic Service Date update failed: "+(playlistUpdate.data.error||playlistUpdate.status));
  const playlistReadback=await call("/api/data",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlists",operation:"select",columns:"id,name,event_date,created_by",filters:[{column:"id",op:"eq",value:testPlaylistId}],limit:1})});
  const savedPlaylist=playlistReadback.data.data?.[0];
  if(playlistReadback.status!==200||savedPlaylist?.name!=="__STAGING_SMOKE_EDITED__"||savedPlaylist?.event_date!=="2099-01-01"||savedPlaylist?.created_by!==userId)throw new Error("Service Date values did not survive readback.");

  const linkCreate = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlist_songs",operation:"insert",payload:{id:testLinkId,playlist_id:testPlaylistId,song_id:testSongId,position:0}})});
  if(linkCreate.status!==200)throw new Error("Synthetic Service Date song add failed: "+(linkCreate.data.error||linkCreate.status));
  const linkRead = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlist_songs",operation:"select",columns:"*",filters:[],orders:[{column:"position",ascending:true}]})});
  if(linkRead.status!==200||!Array.isArray(linkRead.data.data)||!linkRead.data.data.some(x=>x.id===testLinkId))throw new Error("Unfiltered Service Date song-link read failed: "+(linkRead.data.error||linkRead.status));
  const savedLink=linkRead.data.data.find(x=>x.id===testLinkId);
  if(savedLink?.playlist_id!==testPlaylistId||savedLink?.song_id!==testSongId||Number(savedLink?.position)!==0)throw new Error("Playlist-to-song relationship did not persist correctly.");

  const linkReorder = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlist_songs",operation:"update",filters:[{column:"id",op:"eq",value:testLinkId}],payload:{position:3}})});
  if(linkReorder.status!==200)throw new Error("Service Date song reorder failed: "+(linkReorder.data.error||linkReorder.status));
  const flowInsert = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_service_flow",operation:"insert",payload:{playlist_id:testPlaylistId,items:[{id:"smoke-item",title:"Smoke Flow",content:"Synthetic content"}],created_by:userId,updated_at:testNow}})});
  if(flowInsert.status!==200)throw new Error("Custom Service Flow insert failed: "+(flowInsert.data.error||flowInsert.status));
  const flowUpdate = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_service_flow",operation:"update",filters:[{column:"playlist_id",op:"eq",value:testPlaylistId}],payload:{items:[{id:"smoke-item",title:"Smoke Flow Edited",content:"Updated synthetic content"}],updated_at:new Date().toISOString()}})});
  if(flowUpdate.status!==200)throw new Error("Service Flow title/content update failed: "+(flowUpdate.data.error||flowUpdate.status));
  const flowDelete = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_service_flow",operation:"delete",filters:[{column:"playlist_id",op:"eq",value:testPlaylistId}]})});
  if(flowDelete.status!==200)throw new Error("Service Flow delete failed: "+(flowDelete.data.error||flowDelete.status));
  const linkDelete = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlist_songs",operation:"delete",filters:[{column:"id",op:"eq",value:testLinkId}]})});
  if(linkDelete.status!==200)throw new Error("Service Date song remove failed: "+(linkDelete.data.error||linkDelete.status));
  const playlistDelete = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_playlists",operation:"delete",filters:[{column:"id",op:"eq",value:testPlaylistId}]})});
  if(playlistDelete.status!==200)throw new Error("Service Date delete failed: "+(playlistDelete.data.error||playlistDelete.status));
  const songDelete = await call("/api/data", {method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"worship_songs",operation:"delete",filters:[{column:"id",op:"eq",value:testSongId}]})});
  if(songDelete.status!==200)throw new Error("Synthetic song delete failed: "+(songDelete.data.error||songDelete.status));
  console.log("Song CRUD, Service Date CRUD, unfiltered song links, reorder, and custom Service Flow CRUD: passed");

  const publicChurchRead = await call("/api/data",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({schema:"public",table:"church_records",operation:"select",columns:"id",filters:[],limit:1})});
  if(publicChurchRead.status!==200)throw new Error("Public church-record read was blocked.");
  const deniedChurchWrite = await call("/api/data",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({schema:"public",table:"church_records",operation:"insert",payload:{collection:"smoke",id:username,data:{}}})});
  if(deniedChurchWrite.status!==403)throw new Error("Member account was allowed to write church_records.");
  console.log("Church records public-read / member-write-denied boundary: passed");

  const wrongBucketDelete = await call("/api/storage/remove",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({bucket:"church-branding",paths:["nonexistent-smoke-object"]})});
  if(wrongBucketDelete.status!==403)throw new Error("Background-delete permission incorrectly allowed church-branding deletion.");
  console.log("R2 bucket-specific deletion boundary: passed");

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
      playlist_id:testPlaylistId,song_id:testSongId,song_index:0,transpose:2,presentation_state:{section_index:0,slide_index:1,blank:false,custom_slide:null,backdrop:{type:"image",url:"staging-smoke-background"},session_timer_started_at:startedAt,session_timer_ended_at:endedAt}
    }})
  });
  if(endedSession.status!==200)throw new Error("Live session end update failed: "+(endedSession.data?.error||endedSession.status));
  const endedCheck=await call("/api/data", {
    method:"POST",headers:{ "Content-Type":"application/json",Authorization:"Bearer "+token },
    body:JSON.stringify({schema:"public",table:"worship_live_sessions",operation:"select",columns:"id,is_live,playlist_id,song_id,song_index,transpose,presentation_state",filters:[{column:"id",op:"eq",value:sessionRow.id}],limit:1})
  });
  if(endedCheck.status!==200||endedCheck.data.data?.[0]?.is_live!==false||endedCheck.data.data?.[0]?.playlist_id!==testPlaylistId||endedCheck.data.data?.[0]?.song_id!==testSongId||endedCheck.data.data?.[0]?.transpose!==2||endedCheck.data.data?.[0]?.presentation_state?.slide_index!==1||endedCheck.data.data?.[0]?.presentation_state?.backdrop?.url!=="staging-smoke-background")throw new Error("Song, slide, key and background state did not persist.");
  await d1("DELETE FROM worship_live_sessions WHERE id=?", [sessionRow.id]);
  console.log("Live session create, generated ID/timestamps, and end-session update: passed");

  const uploadImage = await call("/api/storage/worship-backdrops/" + imagePath.split("/").map(encodeURIComponent).join("/"), {
    method:"PUT", headers:{ Authorization:"Bearer "+token, "X-Content-Type":"image/png", "X-Upsert":"false" },
    body:new Uint8Array([137,80,78,71,13,10,26,10])
  });
  if(uploadImage.status!==200)throw new Error("Image-only permission should allow image upload: "+(uploadImage.data.error||uploadImage.status));
  uploaded = true;
  const denyVideo = await call("/api/storage/worship-backdrops/" + videoPath.split("/").map(encodeURIComponent).join("/"), {
    method:"PUT", headers:{ Authorization:"Bearer "+token, "X-Content-Type":"video/mp4", "X-Upsert":"false" }, body:new Uint8Array([0,0,0,0])
  });
  if(denyVideo.status!==403)throw new Error("Image-only permission incorrectly allowed video upload.");
  const download = await fetch(workerUrl + "/api/storage/worship-backdrops/" + imagePath.split("/").map(encodeURIComponent).join("/"));
  if(!download.ok || (await download.arrayBuffer()).byteLength!==8)throw new Error("R2 image object read failed.");
  console.log("R2 image upload/read and image-only permission boundary: passed");

  const videoPermissions=["presenter_upload_background_videos","presenter_delete_backgrounds"];
  await d1("UPDATE auth_users SET raw_app_meta_data=? WHERE id=?", [JSON.stringify({role:"member",status:"active",must_change_password:false,permissions:videoPermissions,permission_schema_version:2}),userId]);
  await d1("UPDATE worship_accounts SET sections=? WHERE user_id=?", [JSON.stringify(videoPermissions),userId]);
  const videoRefresh=await call("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"refresh",refresh_token:refreshToken})});
  if(videoRefresh.status!==200||!videoRefresh.data.session?.access_token)throw new Error("Could not refresh session for video permission test.");
  token=videoRefresh.data.session.access_token;accessToken=token;refreshToken=videoRefresh.data.session.refresh_token;
  const uploadVideo=await call("/api/storage/worship-backdrops/"+videoPath.split("/").map(encodeURIComponent).join("/"),{
    method:"PUT",headers:{Authorization:"Bearer "+token,"X-Content-Type":"video/mp4","X-Upsert":"false"},body:new Uint8Array([0,0,0,0])
  });
  if(uploadVideo.status!==200)throw new Error("Video-only permission should allow video upload: "+(uploadVideo.data.error||uploadVideo.status));
  const denyImage=await call("/api/storage/worship-backdrops/"+imagePath.split("/").map(encodeURIComponent).join("/"),{
    method:"PUT",headers:{Authorization:"Bearer "+token,"X-Content-Type":"image/png","X-Upsert":"false"},body:new Uint8Array([137,80,78,71,13,10,26,10])
  });
  if(denyImage.status!==403)throw new Error("Video-only permission incorrectly allowed image upload.");
  console.log("R2 video upload and video-only permission boundary: passed");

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

  const passwordChange = await call("/api/auth",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({action:"profile",currentPassword:password,newPassword:"Smoke-Changed-Password!2026"})});
  if(passwordChange.status!==200||passwordChange.data.ok!==true)throw new Error("Current-password profile update failed: "+(passwordChange.data.error||passwordChange.status));
  const oldLogin = await call("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"login",username,password})});
  if(oldLogin.status!==401)throw new Error("Old password remained valid after password change.");
  password = "Smoke-Changed-Password!2026";
  const newLogin = await call("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"login",username,password})});
  if(newLogin.status!==200||!newLogin.data.session?.access_token)throw new Error("New password could not sign in.");
  token=newLogin.data.session.access_token;accessToken=token;refreshToken=newLogin.data.session.refresh_token;
  console.log("Password change, old-password rejection, and new-password login: passed");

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
      body:JSON.stringify({bucket:"worship-backdrops",paths:[imagePath,videoPath]})
    }).catch(()=>{});
  }
  if (testPlaylistId) {
    await d1("DELETE FROM worship_service_flow WHERE playlist_id=?", [testPlaylistId]).catch(()=>{});
    await d1("DELETE FROM worship_playlist_songs WHERE playlist_id=?", [testPlaylistId]).catch(()=>{});
    await d1("DELETE FROM worship_playlists WHERE id=?", [testPlaylistId]).catch(()=>{});
  }
  if (testSongId) await d1("DELETE FROM worship_songs WHERE id=?", [testSongId]).catch(()=>{});
  if (userId) {
    await d1("DELETE FROM auth_refresh_sessions WHERE user_id=?", [userId]).catch(()=>{});
    await d1("DELETE FROM worship_accounts WHERE user_id=?", [userId]).catch(()=>{});
    await d1("DELETE FROM auth_users WHERE id=?", [userId]).catch(()=>{});
  }
}