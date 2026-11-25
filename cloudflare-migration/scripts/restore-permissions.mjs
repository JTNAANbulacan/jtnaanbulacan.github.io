import pg from "pg";
const { Client } = pg;
const accountId=process.env.CLOUDFLARE_ACCOUNT_ID,apiToken=process.env.CLOUDFLARE_API_TOKEN,sourceUrl=process.env.SUPABASE_DB_URL;
if(!accountId||!apiToken||!sourceUrl)throw new Error("Required migration secrets are not configured.");
const headers={Authorization:"Bearer "+apiToken,"Content-Type":"application/json"};
async function api(url,options={}){const r=await fetch(url,{...options,headers:{...headers,...(options.headers||{})}});const j=await r.json().catch(()=>({}));if(!r.ok||j.success===false)throw new Error((j.errors||[]).map(x=>x.message).join("; ")||"Cloudflare API request failed: "+r.status);return j;}
const root="https://api.cloudflare.com/client/v4/accounts/"+accountId;
const list=await api(root+"/d1/database"),db=(list.result||[]).find(x=>x.name==="jtnaan-worship-staging");
if(!db?.uuid)throw new Error("Staging D1 database not found.");
async function d1(sql,params=[]){return api(root+"/d1/database/"+db.uuid+"/query",{method:"POST",body:JSON.stringify({sql,params})});}
const source=new Client({connectionString:sourceUrl,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:20000});
await source.connect();
try{
 const result=await source.query("SELECT a.user_id,a.username_key,a.sections,u.raw_app_meta_data FROM public.worship_accounts a JOIN auth.users u ON u.id=a.user_id WHERE a.username_key <> 'admin@mart'");
 const audit=[];
 for(const row of result.rows){
  const sm=row.raw_app_meta_data&&typeof row.raw_app_meta_data==="object"?row.raw_app_meta_data:JSON.parse(row.raw_app_meta_data||"{}");
  let list=Array.isArray(sm.permissions)?sm.permissions:row.sections;
  if(typeof list==="string"){try{list=JSON.parse(list)}catch{list=[]}}
  if(!Array.isArray(list))list=[];
  const permissions=[...new Set(list.filter(x=>typeof x==="string"))];
  const found=await d1("SELECT raw_app_meta_data FROM auth_users WHERE id=?",[row.user_id]);
  const target=found.result?.[0]?.results?.[0];if(!target)throw new Error("Missing staging auth account: "+row.username_key);
  let meta=target.raw_app_meta_data;if(typeof meta==="string")meta=JSON.parse(meta||"{}");if(!meta||typeof meta!=="object")meta={};
  meta.permissions=permissions;meta.permission_schema_version=2;
  await d1("UPDATE auth_users SET raw_app_meta_data=? WHERE id=?",[JSON.stringify(meta),row.user_id]);
  await d1("UPDATE worship_accounts SET sections=? WHERE user_id=?",[JSON.stringify(permissions),row.user_id]);
  audit.push({account:row.username_key,permissionCount:permissions.length});
 }
 console.log(JSON.stringify({status:"staging_permissions_restored_from_source",accounts:audit.length,audit}));
}finally{await source.end();}
