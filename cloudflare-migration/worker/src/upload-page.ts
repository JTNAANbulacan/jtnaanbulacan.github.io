export const MIGRATION_UPLOAD_PAGE = String.raw\`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>JTNAAN Media Migration</title>
<style>
:root{color-scheme:dark;font-family:Inter,Segoe UI,Arial,sans-serif;background:#090d1b;color:#edf1ff}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 20% 0,#28204d 0,transparent 45%),#090d1b;padding:28px}
main{max-width:850px;margin:auto}.card{background:#141a2b;border:1px solid #343c58;border-radius:18px;padding:24px;margin:18px 0;box-shadow:0 18px 60px #0005}
h1{margin:0 0 8px;font-size:26px}p{color:#b8c1d9;line-height:1.55}.gold{color:#f2c96d}.row{display:flex;gap:12px;flex-wrap:wrap}label{display:block;font-size:13px;color:#c7cde0;margin:12px 0 6px}
input{width:100%;padding:12px;border-radius:9px;border:1px solid #46506d;background:#0c1221;color:white}
button{border:0;border-radius:9px;background:#7254c7;color:white;font-weight:700;padding:12px 18px;cursor:pointer;margin-top:14px}
button:disabled{opacity:.5;cursor:wait}.secondary{background:#27314b}.danger{background:#6f2d48}
#uploadPanel[hidden],#loginPanel[hidden]{display:none}.status{padding:12px;background:#0b1220;border:1px solid #313c59;border-radius:9px;margin-top:14px;white-space:pre-wrap;overflow-wrap:anywhere}
progress{width:100%;height:16px;margin-top:14px;accent-color:#a78bfa}.small{font-size:12px}.warning{color:#f6d28b}.success{color:#86efac}
</style>
</head>
<body>
<main>
  <h1><span class="gold">JTNAAN</span> Media Migration</h1>
  <p>Secure staging upload for your existing worship backgrounds, videos, church logo and Service Flow media. This tool writes only to the isolated Cloudflare staging bucket.</p>
  <section class="card" id="loginPanel">
    <h2>Super Admin sign-in</h2>
    <p>Sign in using the existing Admin@Mart account. Your password is sent only to the staging Worker and is not stored by this page.</p>
    <form id="loginForm">
      <label for="username">Username</label><input id="username" autocomplete="username" value="admin@mart" required>
      <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required>
      <button id="loginButton" type="submit">Sign in securely</button>
    </form>
    <div id="loginStatus" class="status" hidden></div>
  </section>
  <section class="card" id="uploadPanel" hidden>
    <div class="row" style="justify-content:space-between;align-items:center">
      <h2>Upload your media backup</h2><button id="logoutButton" class="secondary" type="button">Sign out</button>
    </div>
    <p class="warning">Choose the backup's root folder—the folder containing <b>worship-backdrops</b> and <b>church-branding</b>. Keep the original folder structure so all saved background and Service Flow paths continue to match.</p>
    <label for="folderInput">Media backup folder</label>
    <input id="folderInput" type="file" webkitdirectory directory multiple>
    <div id="selectionInfo" class="status">No folder selected.</div>
    <button id="uploadButton" type="button" disabled>Upload media to staging R2</button>
    <progress id="progress" value="0" max="100"></progress>
    <div id="uploadStatus" class="status">Waiting for media selection.</div>
    <button id="verifyButton" type="button" class="secondary" disabled>Verify all 225 expected objects</button>
    <div id="verifyStatus" class="status" hidden></div>
  </section>
  <p class="small">Do not close this tab while files are uploading. Uploads are sent one file at a time. Existing object names are not overwritten.</p>
</main>
<script>
(function(){
  var token="";
  var $=function(id){return document.getElementById(id)};
  var allowed=["worship-backdrops","church-branding"];
  function show(el,msg){el.hidden=false;el.textContent=msg}
  async function jsonFetch(path,options){
    var response=await fetch(path,options);
    var data=await response.json().catch(function(){return {}});
    return {status:response.status,data:data};
  }
  $("loginForm").addEventListener("submit",async function(event){
    event.preventDefault();
    $("loginButton").disabled=true;
    show($("loginStatus"),"Signing in...");
    try{
      var result=await jsonFetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"login",username:$("username").value.trim(),password:$("password").value})});
      if(result.status!==200||!result.data.session)throw new Error(result.data.error||"Sign-in failed.");
      if(result.data.user?.role!=="super_admin"||String(result.data.user?.username||"").toLowerCase()!=="admin@mart")throw new Error("Only the existing Admin@Mart Super Admin account can use this migration uploader.");
      if(result.data.user?.must_change_password===true)throw new Error("This account requires a temporary password change first. Do not bypass that requirement.");
      token=result.data.session.access_token;
      $("password").value="";
      $("loginPanel").hidden=true;
      $("uploadPanel").hidden=false;
      show($("uploadStatus"),"Signed in as Admin@Mart. Select the root folder containing both media folders.");
    }catch(error){show($("loginStatus"),error.message||String(error))}
    finally{$("loginButton").disabled=false}
  });
  $("folderInput").addEventListener("change",function(){
    var files=Array.from($("folderInput").files||[]);
    var bytes=files.reduce(function(total,file){return total+file.size},0);
    $("selectionInfo").textContent=files.length+" files selected · "+(bytes/1024/1024).toFixed(1)+" MB";
    $("uploadButton").disabled=!files.length;
    $("verifyButton").disabled=false;
  });
  function uploadOne(file,bucket,key,onProgress){
    return new Promise(function(resolve,reject){
      var xhr=new XMLHttpRequest();
      var url="/api/storage/"+bucket+"/"+key.split("/").map(encodeURIComponent).join("/");
      xhr.open("PUT",url,true);
      xhr.setRequestHeader("Authorization","Bearer "+token);
      xhr.setRequestHeader("X-Content-Type",file.type||"application/octet-stream");
      xhr.setRequestHeader("X-Upsert","false");
      xhr.upload.onprogress=function(e){if(e.lengthComputable)onProgress(e.loaded/e.total)};
      xhr.onload=function(){
        if(xhr.status===409){resolve("exists");return}
        if(xhr.status>=200&&xhr.status<300){resolve("uploaded");return}
        reject(new Error("Upload failed for "+key+" (HTTP "+xhr.status+"): "+xhr.responseText));
      };
      xhr.onerror=function(){reject(new Error("Network error while uploading "+key))};
      xhr.send(file);
    });
  }
  $("uploadButton").addEventListener("click",async function(){
    var files=Array.from($("folderInput").files||[]);
    if(!files.length)return;
    $("uploadButton").disabled=true;$("verifyButton").disabled=true;
    var uploaded=0,existing=0,skipped=0,failed=null,totalBytes=files.reduce(function(n,f){return n+f.size},0),doneBytes=0;
    $("progress").value=0;
    try{
      for(var i=0;i<files.length;i++){
        var file=files[i],relative=file.webkitRelativePath||file.name;
        var parts=relative.split("/").filter(Boolean);
        var index=parts.findIndex(function(part){return allowed.indexOf(part)>=0});
        if(index<0||index===parts.length-1){skipped++;continue}
        var bucket=parts[index],key=parts.slice(index+1).join("/");
        show($("uploadStatus"),"Uploading "+(i+1)+" / "+files.length+" · "+relative+"\nUploaded: "+uploaded+" · Already present: "+existing+" · Skipped: "+skipped);
        var result=await uploadOne(file,bucket,key,function(fraction){
          var percent=totalBytes?((doneBytes+file.size*fraction)/totalBytes)*100:0;
          $("progress").value=Math.min(100,percent);
        });
        if(result==="uploaded")uploaded++;else existing++;
        doneBytes+=file.size;
        $("progress").value=totalBytes?(doneBytes/totalBytes)*100:100;
      }
    }catch(error){failed=error.message}
    show($("uploadStatus"),"Upload finished.\nUploaded: "+uploaded+"\nAlready present (not overwritten): "+existing+"\nSkipped (not inside the two expected folders): "+skipped+(failed?"\nSTOPPED: "+failed:"\nYou can now run media verification."));
    $("verifyButton").disabled=false;
    $("uploadButton").disabled=false;
  });
  $("verifyButton").addEventListener("click",async function(){
    $("verifyButton").disabled=true;show($("verifyStatus"),"Checking R2 objects against the source manifest...");
    try{
      var result=await jsonFetch("/api/migration/verify-media",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:"{}"});
      if(result.status!==200)throw new Error(result.data.error||"Media verification failed.");
      var d=result.data;
      show($("verifyStatus"),"Expected: "+d.expected+"\nFound in R2: "+d.actual+"\nMissing: "+d.missing+"\nUnexpected: "+d.extra+"\nSize mismatches: "+d.sizeMismatch+"\nExpected bytes: "+d.expectedBytes+"\nR2 bytes: "+d.actualBytes+"\n"+(d.missing===0&&d.extra===0&&d.sizeMismatch===0?"All media files match the source manifest.":"Media transfer is not complete yet."));
    }catch(error){show($("verifyStatus"),error.message||String(error))}
    finally{$("verifyButton").disabled=false}
  });
  $("logoutButton").addEventListener("click",async function(){
    try{await jsonFetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"logout",refresh_token:""})})}catch{}
    token="";$("uploadPanel").hidden=true;$("loginPanel").hidden=false;
  });
})();
</script>
</body>
</html>\`;
