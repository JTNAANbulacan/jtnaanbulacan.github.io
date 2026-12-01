const base=(process.env.API_BASE||"").replace(/\/$/,"");
if(!base)throw new Error("Set API_BASE to the deployed staging Worker URL.");
const check=(condition,message)=>{if(!condition)throw new Error(message);};
async function readJson(response,label){
  const body=await response.text();
  try{return JSON.parse(body);}catch{
    throw new Error(label+" returned non-JSON HTTP "+response.status+" ("+(response.headers.get("content-type")||"no content-type")+"): "+body.slice(0,500));
  }
}

const healthResponse=await fetch(base+"/health",{cache:"no-store"});
const health=await readJson(healthResponse,"Health endpoint");
check(healthResponse.ok&&health.ok,"D1 schema is not ready: "+JSON.stringify(health));
check(health.d1_tables===8,"Expected 8 D1 tables, found "+health.d1_tables);

const publicRead=await fetch(base+"/api/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({table:"church_records",op:"select",filters:[],limit:10000})});
const publicResult=await readJson(publicRead,"Public record read");
check(publicRead.ok&&!publicResult.error&&Array.isArray(publicResult.data),"Public record read failed.");
check(publicResult.data.length>0,"Imported church records were not returned by the public read.");
check(!publicResult.data.some(r=>["funds","admins","activity","notifications","prayers"].includes(r.collection)),"Public read leaked a restricted collection.");
const publicJson=JSON.stringify(publicResult.data);
check(!publicJson.includes("sbrnofctchqotcjteqxr.supabase.co"),"Public API response still contains a legacy Supabase Storage URL.");
const forgedSync=await fetch(base+"/api/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({table:"church_records",op:"upsert",rows:{collection:"comments",id:"sync:funds:smoke",data:{_realCollection:"funds",_realId:"smoke",payload:{amount:999999}}}})});
check(forgedSync.status===403,"Anonymous users must not write privileged fallback sync records.");
const forgedAdminWrite=await fetch(base+"/api/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({table:"church_records",op:"upsert",rows:{collection:"admins",id:"smoke",data:{password:"not-stored"}}})});
check(forgedAdminWrite.status===403,"Generic API must reject all administrator record writes.");
const unauthDelete=await fetch(base+"/api/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({table:"church_records",op:"delete",filters:[{column:"collection",op:"eq",value:"social"},{column:"id",op:"eq",value:"smoke"}]})});
check(unauthDelete.status===401,"Unauthenticated record deletion must be rejected.");
const legacyAdminRead=await fetch(base+"/api/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({table:"church_records",op:"select",filters:[{column:"collection",op:"eq",value:"admins"}],limit:100})});
const legacyAdminResult=await readJson(legacyAdminRead,"Legacy admin record read");
check(legacyAdminRead.ok&&Array.isArray(legacyAdminResult.data)&&legacyAdminResult.data.length===0,"Legacy admin credential records must never be returned by the generic API.");
const adminListResponse=await fetch(base+"/api/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"list_admins"})});
check(adminListResponse.status===401,"Admin account listing must require authentication.");
const hasCredentialKey=value=>Array.isArray(value)?value.some(hasCredentialKey):!!value&&typeof value==="object"?Object.entries(value).some(([key,item])=>/password|access.?token|refresh.?token|secret|api.?key|service.?role|private.?key/i.test(key)||hasCredentialKey(item)):false;
check(!publicResult.data.some(r=>r.collection==="settings"&&hasCredentialKey(r.data)),"Public settings response exposed a credential-like field.");

const loginResponse=await fetch(base+"/api/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"prepare_login",username:"",password:""})});
check(loginResponse.status===401,"Invalid login should be rejected with HTTP 401.");

const uploadResponse=await fetch(base+"/api/storage/upload",{method:"POST",body:new FormData()});
check(uploadResponse.status===401,"Unauthenticated media upload should be rejected with HTTP 401.");
const privateMediaResponse=await fetch(base+"/media/private/jtnaanbulacan-github-io/not-a-real-file",{cache:"no-store"});
check(privateMediaResponse.status===401,"Private R2 media must require an authenticated admin session.");
const missingPublicMedia=await fetch(base+"/media/__jtnaan_staging_smoke_missing__",{cache:"no-store"});
check(missingPublicMedia.status===404,"Missing public R2 media should return HTTP 404.");

console.log("PASS: health/schema, public read restrictions, invalid-login rejection, unauthenticated-upload rejection.");
