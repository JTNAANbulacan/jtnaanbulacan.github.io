import bcrypt from "bcryptjs";

interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ALLOWED_ORIGIN: string;
  PUBLIC_API_URL: string;
  ASSETS: Fetcher;
}

type Admin = { admin_id:string; username:string; display_name:string; is_owner:number; permissions:string[]; auth_user_id:string|null };
const json=(body:unknown,status=200,origin="*")=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Cache-Control":"no-store","Vary":"Origin"}});
const text=(body:string,status=200,headers:Record<string,string>={})=>new Response(body,{status,headers});
const enc=new TextEncoder();
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const randomToken=()=>{const b=new Uint8Array(32);crypto.getRandomValues(b);return hex(b);};
async function sha256(value:string){return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value))));}
const clean=(v:unknown,max=200)=>String(v??"").trim().slice(0,max);
const parseJson=(v:string|null,fallback:any={})=>{try{return v?JSON.parse(v):fallback;}catch{return fallback;}};
const rowData=(r:any)=>({...r,data:parseJson(r.data,{})});
const normalizeLegacyMedia=(value:any,publicApiUrl:string):any=>{
  if(Array.isArray(value))return value.map((item:any)=>normalizeLegacyMedia(item,publicApiUrl));
  if(value&&typeof value==="object"){
    const out:any={};for(const [k,v] of Object.entries(value))out[k]=normalizeLegacyMedia(v,publicApiUrl);return out;
  }
  if(typeof value!=="string")return value;
  const publicPrefix="https://sbrnofctchqotcjteqxr.supabase.co/storage/v1/object/public/church-media/";
  const privatePrefix="https://sbrnofctchqotcjteqxr.supabase.co/storage/v1/object/authenticated/jtnaanbulacan-github-io/";
  if(value.startsWith(publicPrefix))return publicApiUrl.replace(/\/$/,"")+"/media/"+value.slice(publicPrefix.length);
  if(value.startsWith(privatePrefix))return publicApiUrl.replace(/\/$/,"")+"/media/private/jtnaanbulacan-github-io/"+value.slice(privatePrefix.length);
  return value;
};

const allowedPermissions=["dashboard","about","schedule","devotion","testimony","members","attendance","funds","social","ministries","events","gallery","prayers","support","arrange"];
const publicReadExcluded=new Set(["funds","admins","activity","notifications","prayers"]);
const publicWriteCollections=new Set(["comments","reactions","downloads","prayers","testimony"]);

async function adminForToken(env:Env,token:string):Promise<Admin|null>{
  if(!token)return null;
  const hash=await sha256(token);
  const row=await env.DB.prepare(`SELECT a.admin_id,a.username,a.display_name,a.is_owner,a.permissions,a.auth_user_id
    FROM admin_sessions s JOIN auth_users u ON u.id=s.auth_user_id
    JOIN admin_accounts a ON a.auth_user_id=u.id
    WHERE s.session_hash=? AND s.expires_at>? AND u.deleted_at IS NULL`)
    .bind(hash,new Date().toISOString()).first<any>();
  if(!row)return null;
  const now=new Date().toISOString(),expiry=new Date(Date.now()+30*86400000).toISOString();
  await env.DB.prepare("UPDATE admin_sessions SET expires_at=?,last_seen_at=? WHERE session_hash=?").bind(expiry,now,hash).run();
  return {...row,is_owner:Number(row.is_owner)||0,permissions:parseJson(row.permissions,[])};
}
function bearer(req:Request){const h=req.headers.get("Authorization")||"";return h.startsWith("Bearer ")?h.slice(7):"";}
function adminCan(a:Admin|null,permission:string){return !!a&&(!!a.is_owner||a.permissions.includes(permission));}
function recordPermission(collection:string,data:any={},id=""):string{
  const actual=collection==="comments"&&data?._realCollection?clean(data._realCollection,80):
    collection==="comments"&&id.startsWith("sync:")?clean(id.split(":")[1],80):collection;
  const actualId=collection==="comments"&&data?._realId?clean(data._realId,160):
    collection==="comments"&&id.startsWith("sync:")?id.split(":").slice(2).join(":"):id;
  if(actual==="settings"&&actualId==="order")return "arrange";
  const map:Record<string,string>={
    settings:"dashboard",about:"about",schedule:"schedule",devotion:"devotion",testimony:"testimony",
    members:"members",attendance:"attendance",funds:"funds",social:"social",fbposts:"social",
    ministries:"ministries",events:"events",gallery:"gallery",prayers:"prayers",
    prayer_community:"prayers",prayer_actions:"prayers",support:"support",donate:"support",
    comments:"social",reactions:"social",downloads:"dashboard",activity:"dashboard"
  };
  return map[actual]||"__owner__";
}
function adminCanRecord(a:Admin|null,collection:string,data:any={},id=""){
  const permission=recordPermission(collection,data,id);
  return permission==="__owner__"?!!a?.is_owner:adminCan(a,permission);
}
async function createSession(env:Env,authUserId:string){
  const token=randomToken(),hash=await sha256(token),now=new Date(),expires=new Date(now.getTime()+30*86400000);
  await env.DB.prepare("INSERT INTO admin_sessions(session_hash,auth_user_id,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?)")
    .bind(hash,authUserId,expires.toISOString(),now.toISOString(),now.toISOString()).run();
  return token;
}
async function adminResponse(env:Env,a:Admin,token?:string){
  const admin={id:a.admin_id,username:a.username,name:a.display_name,owner:!!a.is_owner,perms:a.permissions||[]};
  return {ok:true,admin,...(token?{session_token:token}: {})};
}

async function handleAction(req:Request,env:Env,b:any){
  const action=clean(b.action,80),token=bearer(req);
  if(action==="prepare_login"){
    const username=clean(b.username,40).toLowerCase(),password=String(b.password||"");
    if(!username||!password||password.length>128)return json({error:"Invalid username or password."},401);
    const a=await env.DB.prepare("SELECT admin_id,username,login_email,auth_user_id FROM admin_accounts WHERE username=?").bind(username).first<any>();
    if(!a)return json({error:"Invalid username or password."},401);
    let authUserId=a.auth_user_id as string|null;
    if(!authUserId){
      const legacyHashes:Record<string,string>={
        "admin@mart":"6f86ec4fb9bd7be9b1173a48b769997db6b7f6c37ec8a50ddd67d42bf9b6622c",
        "admin02":"9d24a51542ff86b8ccb51b17d6ab83bd47ad209d4a0a85815d8e568bae61e410",
        "admin03":"2a2d4593ffb0521617761ba0ad48e5a7c2c640fdd34860675c5737f6779cb1ec",
        "admin04":"3afbfa30fb55f9405036a3f5ecd845557bad141dd85e4a6529b23e63fb7ece40"
      };
      const actual=await sha256(password);
      if(!legacyHashes[username]||actual!==legacyHashes[username])return json({error:"Invalid username or password."},401);
      authUserId=crypto.randomUUID();
      const hash=await bcrypt.hash(password,12),now=new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO auth_users(id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").bind(authUserId,a.login_email,hash,now,JSON.stringify({admin_id:a.admin_id,role:"admin"}),"{}",now,now),
        env.DB.prepare("UPDATE admin_accounts SET auth_user_id=?,activated_at=? WHERE admin_id=?").bind(authUserId,now,a.admin_id)
      ]);
    }else{
      const u=await env.DB.prepare("SELECT encrypted_password,deleted_at FROM auth_users WHERE id=?").bind(authUserId).first<any>();
      if(!u||u.deleted_at||!u.encrypted_password)return json({error:"Invalid username or password."},401);
      let valid=false;
      try{valid=await bcrypt.compare(password,String(u.encrypted_password));}catch{valid=false;}
      if(!valid)return json({error:"Invalid username or password."},401);
    }
    const sessionToken=await createSession(env,authUserId);
    const fresh=await env.DB.prepare("SELECT admin_id,username,display_name,is_owner,permissions,auth_user_id FROM admin_accounts WHERE admin_id=?").bind(a.admin_id).first<any>();
    return json(await adminResponse(env,{...fresh,is_owner:Number(fresh.is_owner)||0,permissions:parseJson(fresh.permissions,[])},sessionToken),200,env.ALLOWED_ORIGIN);
  }
  if(action==="lookup_admin"){
    const username=clean(b.username,40).toLowerCase();
    const a=await env.DB.prepare("SELECT login_email FROM admin_accounts WHERE username=?").bind(username).first<any>();
    return a?json({ok:true,email:a.login_email},200,env.ALLOWED_ORIGIN):json({error:"Invalid username or password."},404,env.ALLOWED_ORIGIN);
  }
  if(action==="registration_stats"){
    const {results=[]}=await env.DB.prepare("SELECT created_at FROM registrations ORDER BY created_at DESC LIMIT 5000").all<any>();
    return json({ok:true,created_at:results.map((r:any)=>r.created_at)},200,env.ALLOWED_ORIGIN);
  }
  if(action==="register"){
    const full_name=clean(b.full_name,120),age=Number(b.age),church=clean(b.church,160),ministry=clean(b.ministry,160);
    if(full_name.length<2||!Number.isInteger(age)||age<1||age>120||!church||!ministry)return json({error:"Please complete required fields."},400,env.ALLOWED_ORIGIN);
    await env.DB.prepare("INSERT INTO registrations(id,full_name,age,church,ministry,phone,location,notification_opt_in,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(),full_name,age,church,ministry,clean(b.phone,40)||null,clean(b.location,160)||null,b.notification_opt_in===true?1:0,"new",new Date().toISOString()).run();
    return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="bootstrap"){
    const bootstrapToken=String(b.token||""),password=String(b.password||"");
    if(bootstrapToken.length<32||password.length<12||password.length>128)return json({error:"Setup token invalid or password must be at least 12 characters."},400,env.ALLOWED_ORIGIN);
    const tokenHash=await sha256(bootstrapToken);
    const t=await env.DB.prepare("SELECT admin_id,expires_at,consumed_at FROM admin_bootstrap_tokens WHERE token_hash=?").bind(tokenHash).first<any>();
    if(!t||t.consumed_at||new Date(t.expires_at).getTime()<Date.now())return json({error:"Setup link invalid, expired, or already used."},403,env.ALLOWED_ORIGIN);
    const p=await env.DB.prepare("SELECT * FROM admin_accounts WHERE admin_id=?").bind(t.admin_id).first<any>();
    if(!p)return json({error:"Administrator record not found."},404,env.ALLOWED_ORIGIN);
    const authUserId=crypto.randomUUID(),now=new Date().toISOString(),hash=await bcrypt.hash(password,12);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO auth_users(id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").bind(authUserId,p.login_email,hash,now,JSON.stringify({admin_id:p.admin_id,role:"admin"}),"{}",now,now),
      env.DB.prepare("UPDATE admin_accounts SET auth_user_id=?,activated_at=? WHERE admin_id=?").bind(authUserId,now,p.admin_id),
      env.DB.prepare("UPDATE admin_bootstrap_tokens SET consumed_at=? WHERE token_hash=?").bind(now,tokenHash)
    ]);
    const sessionToken=await createSession(env,authUserId);
    const a={...p,auth_user_id:authUserId,is_owner:Number(p.is_owner)||0,permissions:parseJson(p.permissions,[])};
    return json({...await adminResponse(env,a,sessionToken),username:p.username,email:p.login_email},200,env.ALLOWED_ORIGIN);
  }

  // Public prayer-community endpoints do not require an administrator session.
  if(action==="prayer_public_list"){
    const visitor=clean(b.visitor,80);
    const {results:rows=[]}=await env.DB.prepare("SELECT id,data FROM church_records WHERE collection='prayer_community' ORDER BY updated_at DESC LIMIT 500").all<any>();
    const {results:votes=[]}=await env.DB.prepare("SELECT id,data FROM church_records WHERE collection='prayer_actions' LIMIT 10000").all<any>();
    const counts=new Map<string,number>(),mine=new Set<string>();
    for(const v of votes){const d=parseJson(v.data);counts.set(d.prayer_id,(counts.get(d.prayer_id)||0)+1);if(visitor&&d.visitor===visitor)mine.add(d.prayer_id);}
    const prayers=rows.map(rowData).filter((r:any)=>r.data?.visibility==="public").map((r:any)=>({id:r.id,name:r.data.name||"Anonymous",category:r.data.category||"Prayer request",for_whom:r.data.for_whom||"",request:r.data.request||"",status:r.data.status||"Open",created_at:r.data.created_at||r.data.createdAt||null,prayer_count:counts.get(r.id)||0,prayed_by_me:mine.has(r.id)}));
    return json({ok:true,prayers},200,env.ALLOWED_ORIGIN);
  }
  if(action==="prayer_submit"){
    const id=clean(b.id,80),visitor=clean(b.visitor,80),name=clean(b.name||"Anonymous",80)||"Anonymous",category=clean(b.category||"Other",80),contact=clean(b.contact,40),for_whom=clean(b.for_whom,120),request=clean(b.request,2000),visibility=clean(b.visibility,10);
    if(!/^[a-zA-Z0-9_-]{12,80}$/.test(id)||visitor.length<16||visitor.length>80||category.length<2||request.length<5||!["private","public"].includes(visibility))return json({error:"Please check your prayer request and try again."},400,env.ALLOWED_ORIGIN);
    const visitorHash=await sha256(visitor),cutoff=new Date(Date.now()-30000).toISOString();
    const recent=await env.DB.prepare("SELECT id FROM church_records WHERE collection='prayer_community' AND json_extract(data,'$.visitor_hash')=? AND json_extract(data,'$.created_at')>=? LIMIT 1").bind(visitorHash,cutoff).first();
    if(recent)return json({error:"Please wait 30 seconds before submitting another prayer request."},429,env.ALLOWED_ORIGIN);
    const now=new Date().toISOString(),data={name,category,contact,for_whom,request,visibility,status:"Open",created_at:now,visitor_hash:visitorHash};
    try{await env.DB.prepare("INSERT INTO church_records(collection,id,data,updated_at) VALUES('prayer_community',?,?,?)").bind(id,JSON.stringify(data),now).run();}
    catch(e:any){if(String(e?.message||"").includes("UNIQUE"))return json({error:"This request was already submitted. Please refresh the page."},409,env.ALLOWED_ORIGIN);throw e;}
    return json({ok:true,id},200,env.ALLOWED_ORIGIN);
  }
  if(action==="prayer_pray"){
    const id=clean(b.id,80),visitor=clean(b.visitor,80);
    if(!id||visitor.length<16||visitor.length>80)return json({error:"Unable to record your prayer. Please refresh and try again."},400,env.ALLOWED_ORIGIN);
    const pr=await env.DB.prepare("SELECT data FROM church_records WHERE collection='prayer_community' AND id=?").bind(id).first<any>();
    if(!pr||parseJson(pr.data).visibility!=="public")return json({error:"This public prayer request is no longer available."},404,env.ALLOWED_ORIGIN);
    const voteId=id+"_"+await sha256(visitor),now=new Date().toISOString(),data=JSON.stringify({prayer_id:id,visitor});
    await env.DB.prepare("INSERT OR IGNORE INTO church_records(collection,id,data,updated_at) VALUES('prayer_actions',?,?,?)").bind(voteId,data,now).run();
    const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM church_records WHERE collection='prayer_actions' AND json_extract(data,'$.prayer_id')=?").bind(id).first<any>();
    return json({ok:true,prayer_count:Number(count?.n)||0},200,env.ALLOWED_ORIGIN);
  }

  const admin=await adminForToken(env,token);
  if(!admin)return json({error:"Sign in required."},401,env.ALLOWED_ORIGIN);
  if(action==="session")return json(await adminResponse(env,admin),200,env.ALLOWED_ORIGIN);
  if(action==="list_admins"){
    const {results:rows=[]}=await env.DB.prepare("SELECT admin_id,username,display_name,is_owner,permissions,auth_user_id,created_at FROM admin_accounts ORDER BY created_at,username").all<any>();
    const visible=admin.is_owner?rows:rows.filter((r:any)=>r.admin_id===admin.admin_id);
    return json({ok:true,admins:visible.map((r:any)=>({id:r.admin_id,username:r.username,name:r.display_name,owner:!!r.is_owner,perms:parseJson(r.permissions,[]),active:!!r.auth_user_id,created_at:r.created_at}))},200,env.ALLOWED_ORIGIN);
  }
  if(action==="logout"){
    if(token)await env.DB.prepare("DELETE FROM admin_sessions WHERE session_hash=?").bind(await sha256(token)).run();
    return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="prayer_admin_list"){
    if(!adminCan(admin,"prayers"))return json({error:"You do not have permission to manage prayer requests."},403,env.ALLOWED_ORIGIN);
    const {results:rows=[]}=await env.DB.prepare("SELECT id,data FROM church_records WHERE collection='prayer_community' ORDER BY updated_at DESC LIMIT 500").all<any>();
    const {results:votes=[]}=await env.DB.prepare("SELECT data FROM church_records WHERE collection='prayer_actions' LIMIT 10000").all<any>();
    const counts=new Map<string,number>();for(const v of votes){const id=parseJson(v.data).prayer_id;counts.set(id,(counts.get(id)||0)+1);}
    return json({ok:true,prayers:rows.map(rowData).map((r:any)=>({id:r.id,...r.data,prayer_count:counts.get(r.id)||0}))},200,env.ALLOWED_ORIGIN);
  }
  if(action==="prayer_admin_status"){
    if(!adminCan(admin,"prayers"))return json({error:"You do not have permission to manage prayer requests."},403,env.ALLOWED_ORIGIN);
    const id=clean(b.id,80),status=clean(b.status,30);
    if(!id||!["Open","Prayed for","Answered"].includes(status))return json({error:"Invalid prayer status."},400,env.ALLOWED_ORIGIN);
    const old=await env.DB.prepare("SELECT data FROM church_records WHERE collection='prayer_community' AND id=?").bind(id).first<any>();
    if(!old)return json({error:"Prayer request not found."},404,env.ALLOWED_ORIGIN);
    const data={...parseJson(old.data),status};
    await env.DB.prepare("UPDATE church_records SET data=?,updated_at=? WHERE collection='prayer_community' AND id=?").bind(JSON.stringify(data),new Date().toISOString(),id).run();
    return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="save_fund"){
    if(!adminCan(admin,"funds"))return json({error:"You do not have permission to edit funds."},403,env.ALLOWED_ORIGIN);
    const d=b.data||{},id=clean(d.id,100),type=clean(d.type,20),amount=Number(d.amount);
    if(!id||!["Income","Expense"].includes(type)||!Number.isFinite(amount)||amount<0||!clean(d.desc,240)||!clean(d.date,20)||!clean(d.category,120))return json({error:"Please check the fund date, description, type, category, and amount."},400,env.ALLOWED_ORIGIN);
    const cleanData={id,date:String(d.date).slice(0,20),desc:clean(d.desc,240),type,category:clean(d.category,120),amount,createdAt:Number(d.createdAt)||Date.now()},now=new Date().toISOString();
    await env.DB.prepare("INSERT INTO church_records(collection,id,data,updated_at) VALUES('funds',?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at").bind(id,JSON.stringify(cleanData),now).run();
    return json({ok:true,data:cleanData},200,env.ALLOWED_ORIGIN);
  }
  if(action==="delete_fund"){
    if(!adminCan(admin,"funds"))return json({error:"You do not have permission to delete funds."},403,env.ALLOWED_ORIGIN);
    const id=clean(b.id,100);if(!id)return json({error:"Missing fund record ID."},400,env.ALLOWED_ORIGIN);
    await env.DB.prepare("DELETE FROM church_records WHERE collection='funds' AND id=?").bind(id).run();return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="create_admin"){
    if(!admin.is_owner)return json({error:"Only the Super Admin can create administrators."},403,env.ALLOWED_ORIGIN);
    const username=clean(b.username,40).toLowerCase(),display_name=clean(b.name,80),permissions=Array.isArray(b.permissions)?b.permissions.filter((v:any)=>allowedPermissions.includes(v)):[];
    if(username.length<3||!display_name)return json({error:"Name and username are required."},400,env.ALLOWED_ORIGIN);
    const id="adm_"+randomToken().slice(0,20),login_email=id+"@admins.jtnaan.invalid",setupToken=randomToken(),tokenHash=await sha256(setupToken),now=new Date().toISOString();
    try{
      await env.DB.batch([
        env.DB.prepare("INSERT INTO admin_accounts(admin_id,username,login_email,display_name,is_owner,permissions) VALUES(?,?,?,?,0,?)").bind(id,username,login_email,display_name,JSON.stringify(permissions)),
        env.DB.prepare("INSERT INTO admin_bootstrap_tokens(token_hash,admin_id,expires_at) VALUES(?,?,?)").bind(tokenHash,id,new Date(Date.now()+7*86400000).toISOString())
      ]);
    }catch{return json({error:"That username is already in use or the administrator could not be created."},400,env.ALLOWED_ORIGIN);}
    return json({ok:true,admin:{id,name:display_name,username,owner:false,perms:permissions},setup_token:setupToken},200,env.ALLOWED_ORIGIN);
  }
  if(action==="list_registrations"){
    if(!adminCan(admin,"members"))return json({error:"You do not have permission to view registrations."},403,env.ALLOWED_ORIGIN);
    const {results:data=[]}=await env.DB.prepare("SELECT id,full_name,age,church,ministry,phone,location,notification_opt_in,status,created_at FROM registrations ORDER BY created_at DESC LIMIT 500").all<any>();
    const {results:adminRows=[]}=await env.DB.prepare("SELECT admin_id,username,display_name,is_owner,permissions FROM admin_accounts ORDER BY created_at").all<any>();
    const admins=(admin.is_owner?adminRows:adminRows.filter((a:any)=>a.admin_id===admin.admin_id)).map((a:any)=>({id:a.admin_id,username:a.username,name:a.display_name,owner:!!a.is_owner,perms:parseJson(a.permissions,[])}));
    return json({ok:true,admin,registrations:data,admins},200,env.ALLOWED_ORIGIN);
  }
  if(action==="update_admin"){
    if(!admin.is_owner)return json({error:"Only the Super Admin can edit administrators."},403,env.ALLOWED_ORIGIN);
    const id=clean(b.id,100),name=clean(b.name,80),username=clean(b.username,40).toLowerCase(),permissions=Array.isArray(b.permissions)?b.permissions:[];
    if(!id||!name||username.length<3||permissions.some((v:any)=>!allowedPermissions.includes(v)))return json({error:"Invalid admin details."},400,env.ALLOWED_ORIGIN);
    try{
      const result=await env.DB.prepare("UPDATE admin_accounts SET username=?,display_name=?,permissions=? WHERE admin_id=? AND is_owner=0").bind(username,name,JSON.stringify(permissions),id).run();
      if(!result.meta.changes)return json({error:"Administrator not found or cannot be edited."},404,env.ALLOWED_ORIGIN);
    }catch{return json({error:"That username is already in use."},409,env.ALLOWED_ORIGIN);}
    return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="set_admin_password"){
    if(!admin.is_owner)return json({error:"Only the Super Admin can set administrator passwords."},403,env.ALLOWED_ORIGIN);
    const id=clean(b.id,100),password=String(b.password||"");
    if(!id||password.length<12||password.length>128)return json({error:"Use a password between 12 and 128 characters."},400,env.ALLOWED_ORIGIN);
    const target=await env.DB.prepare("SELECT admin_id,login_email,auth_user_id FROM admin_accounts WHERE admin_id=?").bind(id).first<any>();
    if(!target)return json({error:"Administrator not found."},404,env.ALLOWED_ORIGIN);
    const authUserId=target.auth_user_id||crypto.randomUUID(),now=new Date().toISOString(),hash=await bcrypt.hash(password,12);
    if(target.auth_user_id){
      await env.DB.prepare("UPDATE auth_users SET encrypted_password=?,updated_at=? WHERE id=?").bind(hash,now,authUserId).run();
    }else{
      await env.DB.batch([
        env.DB.prepare("INSERT INTO auth_users(id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").bind(authUserId,target.login_email,hash,now,JSON.stringify({admin_id:id,role:"admin"}),"{}",now,now),
        env.DB.prepare("UPDATE admin_accounts SET auth_user_id=?,activated_at=? WHERE admin_id=?").bind(authUserId,now,id)
      ]);
    }
    return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="delete_admin"){
    if(!admin.is_owner)return json({error:"Only the Super Admin can remove administrators."},403,env.ALLOWED_ORIGIN);
    const id=clean(b.id,100);if(!id)return json({error:"Cannot remove this administrator."},400,env.ALLOWED_ORIGIN);
    const target=await env.DB.prepare("SELECT auth_user_id,is_owner FROM admin_accounts WHERE admin_id=?").bind(id).first<any>();
    if(!target)return json({error:"Administrator not found."},404,env.ALLOWED_ORIGIN);
    if(Number(target.is_owner)===1)return json({error:"The Super Admin account cannot be removed."},403,env.ALLOWED_ORIGIN);
    if(target.auth_user_id)await env.DB.prepare("UPDATE auth_users SET deleted_at=? WHERE id=?").bind(new Date().toISOString(),target.auth_user_id).run();
    await env.DB.prepare("DELETE FROM admin_accounts WHERE admin_id=? AND is_owner=0").bind(id).run();return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  if(action==="update_registration"){
    if(!adminCan(admin,"members"))return json({error:"Permission denied."},403,env.ALLOWED_ORIGIN);
    const id=clean(b.id,100),status=clean(b.status,20);if(!id||!["new","reviewed","approved","rejected"].includes(status))return json({error:"Invalid update."},400,env.ALLOWED_ORIGIN);
    await env.DB.prepare("UPDATE registrations SET status=? WHERE id=?").bind(status,id).run();return json({ok:true},200,env.ALLOWED_ORIGIN);
  }
  return json({error:"Unknown action."},400,env.ALLOWED_ORIGIN);
}

function filtersSql(filters:any[],params:any[]){
  const allowed=new Set(["collection","id","updated_at","data"]);
  let sql="";
  for(const f of filters){if(!allowed.has(f.column))continue;const op=f.op;
    if(op==="eq"){sql+=` AND ${f.column}=?`;params.push(f.value);}
    else if(op==="like"){sql+=` AND ${f.column} LIKE ?`;params.push(f.value);}
    else if(op==="gte"){sql+=` AND ${f.column}>=?`;params.push(f.value);}
    else if(op==="in"&&Array.isArray(f.value)&&f.value.length){sql+=` AND ${f.column} IN (${f.value.map(()=>"?").join(",")})`;params.push(...f.value);}
  }
  return sql;
}
async function handleQuery(req:Request,env:Env,body:any){
  const token=bearer(req),admin=await adminForToken(env,token);
  const table=clean(body.table,40);if(table!=="church_records")return json({error:"Unsupported data table."},400,env.ALLOWED_ORIGIN);
  const op=clean(body.op,20),filters=Array.isArray(body.filters)?body.filters:[],params:any[]=[];
  if(op==="select"){
    let sql="SELECT collection,id,data,updated_at FROM church_records WHERE collection<>? AND 1=1"+filtersSql(filters,params);
    params.unshift("admins");
    if(!admin){sql+=" AND collection NOT IN ("+[...publicReadExcluded].map(()=>"?").join(",")+") AND NOT (collection='settings' AND id='fb_sync')";params.push(...publicReadExcluded);}
    if(body.order?.column==="updated_at")sql+=" ORDER BY updated_at "+(body.order.ascending?"ASC":"DESC");
    else sql+=" ORDER BY collection ASC,id ASC";
    sql+=" LIMIT ?";params.push(Math.min(Math.max(Number(body.limit)||5000,1),10000));
    const {results=[]}=await env.DB.prepare(sql).bind(...params).all<any>();
    let data=results.map(rowData).map((row:any)=>({...row,data:normalizeLegacyMedia(row.data,env.PUBLIC_API_URL)}));
    // Strip credential-like values from settings for every browser role. Secrets
    // must never be delivered to the frontend, including to non-owner admins.
    const stripPublicSecrets=(value:any):any=>{
      if(Array.isArray(value))return value.map(stripPublicSecrets);
      if(value&&typeof value==="object"){
        const safe:any={};
        for(const [key,item] of Object.entries(value)){
          if(/password|access.?token|refresh.?token|secret|api.?key|service.?role|private.?key/i.test(key))continue;
          safe[key]=stripPublicSecrets(item);
        }
        return safe;
      }
      return value;
    };
    data=data.filter((row:any)=>{
      // Old fallback sync rows can otherwise expose restricted collections
      // through the publicly-readable comments collection.
      if(row.collection==="comments"&&row.data?._realCollection&&!admin)return false;
      if(!admin||admin.is_owner)return true;
      if(row.collection==="settings")return true;
      return adminCanRecord(admin,row.collection,row.data,row.id);
    });
    for(const row of data)if(row.collection==="settings")row.data=stripPublicSecrets(row.data);
    if(body.single==="maybe")return json({data:data[0]||null,error:null},200,env.ALLOWED_ORIGIN);
    if(body.single==="one")return data.length===1?json({data:data[0],error:null},200,env.ALLOWED_ORIGIN):json({data:null,error:{message:"Expected one row."}},406,env.ALLOWED_ORIGIN);
    return json({data,error:null},200,env.ALLOWED_ORIGIN);
  }
  if(op==="upsert"||op==="insert"){
    const rows=Array.isArray(body.rows)?body.rows:[body.rows];if(!rows.length||!rows[0])return json({data:null,error:{message:"No rows supplied."}},400,env.ALLOWED_ORIGIN);
    const statements=[];
    for(const r of rows){
      const collection=clean(r.collection,80),id=clean(r.id,160);
      if(collection==="admins")return json({data:null,error:{message:"Administrator records must use the protected admin account endpoints."}},403,env.ALLOWED_ORIGIN);
      if(!collection||!id)return json({data:null,error:{message:"Record collection and id are required."}},400,env.ALLOWED_ORIGIN);
      const publicAllowed=!admin&&publicWriteCollections.has(collection);
      if(!admin&&!publicAllowed)return json({data:null,error:{message:"Administrator sign in required."}},401,env.ALLOWED_ORIGIN);
      const recordData=r.data??{};
      if(!admin&&collection==="comments"&&recordData&&recordData._realCollection)return json({data:null,error:{message:"Fallback sync records require an authorized administrator."}},403,env.ALLOWED_ORIGIN);
      if(admin&&!adminCanRecord(admin,collection,recordData,id))return json({data:null,error:{message:"You do not have permission to edit this section."}},403,env.ALLOWED_ORIGIN);
      const data=JSON.stringify(recordData),updated=clean(r.updated_at||new Date().toISOString(),40);
      let stmt:D1PreparedStatement;
      if(!admin&&op==="upsert"&&!["reactions","downloads"].includes(collection)){
        stmt=env.DB.prepare("INSERT OR IGNORE INTO church_records(collection,id,data,updated_at) VALUES(?,?,?,?)").bind(collection,id,data,updated);
      }else if(op==="upsert"){
        stmt=env.DB.prepare("INSERT INTO church_records(collection,id,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at").bind(collection,id,data,updated);
      }else{
        stmt=env.DB.prepare("INSERT INTO church_records(collection,id,data,updated_at) VALUES(?,?,?,?)").bind(collection,id,data,updated);
      }
      statements.push(stmt);
    }
    try{await env.DB.batch(statements);}catch(e:any){return json({data:null,error:{message:"Record write failed.",detail:String(e?.message||"")}},400,env.ALLOWED_ORIGIN);}
    return json({data:rows,error:null},200,env.ALLOWED_ORIGIN);
  }
  if(op==="delete"){
    if(!admin)return json({data:null,error:{message:"Administrator sign in required."}},401,env.ALLOWED_ORIGIN);
    const collectionFilter=filters.find((f:any)=>f.column==="collection"&&f.op==="eq");
    const idFilter=filters.find((f:any)=>f.column==="id"&&f.op==="eq");
    if(!collectionFilter||!idFilter)return json({data:null,error:{message:"Delete requires one exact collection and record ID."}},400,env.ALLOWED_ORIGIN);
    const collection=clean(collectionFilter.value,80),id=clean(idFilter.value,160);
    if(collection==="admins")return json({data:null,error:{message:"Administrator records must use the protected admin account endpoints."}},403,env.ALLOWED_ORIGIN);
    if(!adminCanRecord(admin,collection,{},id))return json({data:null,error:{message:"You do not have permission to delete from this section."}},403,env.ALLOWED_ORIGIN);
    const sql="DELETE FROM church_records WHERE 1=1"+filtersSql(filters,params);
    await env.DB.prepare(sql).bind(...params).run();return json({data:null,error:null},200,env.ALLOWED_ORIGIN);
  }
  return json({data:null,error:{message:"Unsupported data operation."}},400,env.ALLOWED_ORIGIN);
}

async function handleUpload(req:Request,env:Env){
  const admin=await adminForToken(env,bearer(req));if(!admin)return json({error:"Sign in required."},401,env.ALLOWED_ORIGIN);
  const form=await req.formData(),file=form.get("file"),requestedKey=clean(form.get("key"),240);
  const folder=clean(form.get("folder"),60).replace(/[^a-zA-Z0-9_-]/g,"");
  if(!(file instanceof File)||!file.size||file.size>40*1024*1024)return json({error:"Choose a file up to 40 MB."},400,env.ALLOWED_ORIGIN);
  const ext=(file.name.split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"").slice(0,8)||"bin";
  const safeKey=requestedKey.split("/").filter(Boolean).map((part:string)=>part.replace(/[^a-zA-Z0-9_.-]/g,"")).join("/");
  if(requestedKey&&(!safeKey||safeKey.includes("..")||safeKey.startsWith("/")))return json({error:"Invalid media path."},400,env.ALLOWED_ORIGIN);
  const key=safeKey||(folder||"uploads")+"/"+Date.now()+"_"+randomToken().slice(0,8)+"."+ext;
  await env.MEDIA.put(key,file.stream(),{httpMetadata:{contentType:file.type||"application/octet-stream",cacheControl:"public, max-age=31536000, immutable"},customMetadata:{originalName:file.name.slice(0,200)}});
  return json({ok:true,key,publicUrl:env.PUBLIC_API_URL+"/media/"+key},200,env.ALLOWED_ORIGIN);
}
async function handleMedia(req:Request,env:Env,key:string){
  if(key.startsWith("private/")){
    const admin=await adminForToken(env,bearer(req));
    if(!admin)return text("Unauthorized",401,{"Cache-Control":"no-store"});
  }
  const obj=await env.MEDIA.get(key);if(!obj)return text("Not found",404,{"Cache-Control":"no-store"});
  const headers=new Headers();obj.writeHttpMetadata(headers);headers.set("etag",obj.httpEtag);
  headers.set("Access-Control-Allow-Origin",env.ALLOWED_ORIGIN==="*"?"*":(req.headers.get("Origin")||env.ALLOWED_ORIGIN));headers.set("Vary","Origin");
  headers.set("Cache-Control",key.startsWith("private/")?"private, no-store":"public, max-age=31536000, immutable");
  return new Response(obj.body,{headers});
}

export default {
  async fetch(req:Request,env:Env):Promise<Response>{
    const origin=req.headers.get("Origin")||"";
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":env.ALLOWED_ORIGIN==="*"?"*":(origin===env.ALLOWED_ORIGIN?origin:"null"),"Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Max-Age":"86400","Vary":"Origin"}});
    const url=new URL(req.url);
    try{
      if(url.pathname==="/health"&&req.method==="GET"){
        const db=await env.DB.prepare("SELECT COUNT(*) AS tables_count FROM sqlite_master WHERE type='table' AND name IN ('church_records','admin_accounts','admin_bootstrap_tokens','registrations','auth_users','admin_sessions','rate_limits','migration_metadata')").first<any>();
        const count=Number(db?.tables_count)||0,ready=count===8;
        return json({ok:ready,service:"jtnaan-public-api-staging",d1_tables:count,expected_tables:8,r2:"bound",schema_ready:ready},ready?200:503,env.ALLOWED_ORIGIN);
      }
      if(origin&&env.ALLOWED_ORIGIN!=="*"&&origin!==env.ALLOWED_ORIGIN)return json({error:"Origin not allowed."},403,"null");
      if(url.pathname.startsWith("/media/")&&req.method==="GET")return handleMedia(req,env,decodeURIComponent(url.pathname.slice(7)));
      // Serve website pages and static assets before enforcing POST-only API routes.
      if((req.method==="GET"||req.method==="HEAD")&&!url.pathname.startsWith("/api/"))return env.ASSETS.fetch(req);
      if(req.method!=="POST")return json({error:"Method not allowed."},405,env.ALLOWED_ORIGIN);
      if(url.pathname==="/api/action")return handleAction(req,env,await req.json());
      if(url.pathname==="/api/query")return handleQuery(req,env,await req.json());
      if(url.pathname==="/api/storage/upload")return handleUpload(req,env);
      return json({error:"Not found."},404,env.ALLOWED_ORIGIN);
    }catch(e:any){
      console.error("JTNAAN public API error",e);
      return json({error:"Request failed. Please try again."},500,env.ALLOWED_ORIGIN);
    }
  }
};
