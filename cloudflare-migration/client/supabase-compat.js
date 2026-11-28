const SESSION_KEY = "jtnaan_cloudflare_session_v1";
const json = (value) => JSON.stringify(value);
const parse = (value, fallback = null) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };
const decodeJwt = (token) => { try { const part=token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/"); return JSON.parse(decodeURIComponent(escape(atob(part)))); } catch { return {}; } };

class Query {
  constructor(client, table, schema = "public") {
    this.client=client; this.table=table; this.schemaName=schema;
    this.operation="select"; this.columns="*"; this.payload=null; this.filters=[];
    this.orders=[]; this.maxRows=null; this.offset=null; this.conflict=null;
    this.singleMode=null; this.returning=false; this.executed=null;
  }
  select(columns="*", options={}) { this.columns=columns; this.returning=true; if(options.head)this.head=true; return this; }
  insert(values, options={}) { this.operation="insert"; this.payload=values; this.returning=!!options.returning; return this; }
  update(values, options={}) { this.operation="update"; this.payload=values; this.returning=!!options.returning; return this; }
  delete(options={}) { this.operation="delete"; this.returning=!!options.returning; return this; }
  upsert(values, options={}) { this.operation="upsert"; this.payload=values; this.conflict=options.onConflict||null; this.returning=!!options.returning; return this; }
  eq(column,value) { this.filters.push({column,op:"eq",value}); return this; }
  neq(column,value) { this.filters.push({column,op:"neq",value}); return this; }
  is(column,value) { this.filters.push({column,op:"is",value}); return this; }
  in(column,values) { this.filters.push({column,op:"in",value:values}); return this; }
  gt(column,value) { this.filters.push({column,op:"gt",value}); return this; }
  gte(column,value) { this.filters.push({column,op:"gte",value}); return this; }
  lt(column,value) { this.filters.push({column,op:"lt",value}); return this; }
  lte(column,value) { this.filters.push({column,op:"lte",value}); return this; }
  order(column,options={}) { this.orders.push({column,ascending:options.ascending!==false}); return this; }
  limit(value) { this.maxRows=Math.max(0,Number(value)||0); return this; }
  range(from,to) { this.offset=[Math.max(0,Number(from)||0),Math.max(0,Number(to)||0)]; return this; }
  single() { this.singleMode="single"; return this.execute(); }
  maybeSingle() { this.singleMode="maybe"; return this.execute(); }
  match(values) { for(const [k,v] of Object.entries(values||{}))this.eq(k,v); return this; }
  then(resolve,reject) { return this.execute().then(resolve,reject); }
  async execute() {
    if(this.executed)return this.executed;
    this.executed=(async()=>{
      try{
        const result=await this.client.request(this.schemaName==="storage"?"/api/storage/list":"/api/data",{method:"POST",body:{
          schema:this.schemaName,table:this.table,operation:this.operation,columns:this.columns,
          payload:this.payload,filters:this.filters,orders:this.orders,limit:this.maxRows,range:this.offset,
          onConflict:this.conflict,returning:this.returning,head:!!this.head
        }});
        if(result.error)return result;
        let data=result.data;
        if(this.singleMode==="single"){
          if(!Array.isArray(data)||data.length!==1)return {data:null,error:{message:"Expected exactly one row.",code:"PGRST116"}};
          data=data[0];
        } else if(this.singleMode==="maybe"){
          if(Array.isArray(data)){if(data.length>1)return {data:null,error:{message:"Expected zero or one row.",code:"PGRST116"}};data=data[0]??null;}
        }
        return {...result,data};
      }catch(e){return {data:null,error:{message:e?.message||String(e)}}}
    })();
    return this.executed;
  }
}

class Channel {
  constructor(client,name,options={}){this.client=client;this.name=name;this.options=options;this.handlers=[];this.status="CLOSED";this.timer=null;this.closed=false;this.presence={};this.bc=null;this.broadcastSince=0;}
  on(type,filter,callback){
    if(typeof filter==="function"){callback=filter;filter={};}
    this.handlers.push({type,filter:filter||{},callback});
    return this;
  }
  subscribe(callback){
    this.closed=false;this.status="SUBSCRIBED";
    if(typeof BroadcastChannel!=="undefined"){
      this.bc=new BroadcastChannel("jtnaan:"+this.name);
      this.bc.onmessage=e=>this.dispatchBroadcast(e.data);
    }
    if(this.handlers.some(h=>h.type==="postgres_changes"))this.poll();
    if(this.handlers.some(h=>h.type==="presence"))this.presencePoll();
    if(this.handlers.some(h=>h.type==="broadcast"))this.broadcastPoll();
    Promise.resolve().then(()=>callback?.("SUBSCRIBED"));
    return this;
  }
  dispatchBroadcast(payload){
    for(const h of this.handlers)if(h.type==="broadcast")h.callback?.({event:h.filter.event||"message",payload});
  }
  async send(message){
    if(message?.type==="broadcast"){
      try{
        await this.client.request("/api/realtime/broadcast",{method:"POST",body:{channel:this.name,payload:message.payload}});
        this.bc?.postMessage(message.payload);
        return {status:"ok"};
      }catch(error){
        return {status:"error",error:error?.message||"Realtime broadcast failed."};
      }
    }
    return {status:"error",error:"Unsupported realtime message type."};
  }
  async track(state){
    this.presence[this.client.userId||"anonymous"]=state;
    try{await this.client.request("/api/realtime/presence",{method:"POST",body:{channel:this.name,state}})}catch{}
    return "ok";
  }
  presenceState(){return this.presence;}
  async poll(){
    while(!this.closed){
      for(const h of this.handlers.filter(x=>x.type==="postgres_changes")){
        try{
          const {data}=await this.client.request("/api/realtime/snapshot",{method:"POST",body:{table:h.filter.table,filter:h.filter.filter}});
          const key=this.name+":"+h.filter.table+":"+(h.filter.filter||"");
          const old=this.client.realtimeCache.get(key);
          const current=json(data||[]);
          if(old!==undefined&&old!==current){
            const previous=parse(old,[]),next=data||[];
            const oldRow=previous.find(x=>x?.id&&next.some(y=>y?.id===x.id))||previous[0]||null;
            const newRow=next.find(x=>x?.id&&(previous.some(y=>y?.id===x.id)))||next[0]||null;
            h.callback?.({event:"UPDATE",new:newRow,old:oldRow});
          }
          this.client.realtimeCache.set(key,current);
        }catch{}
      }
      await new Promise(r=>setTimeout(r,1200));
    }
  }
  async broadcastPoll(){
    let initialized=false;
    while(!this.closed){
      try{
        if(!initialized){
          const latest=await this.client.request("/api/realtime/broadcast",{method:"GET",query:{channel:this.name,latest:"1"}});
          this.broadcastSince=Math.max(this.broadcastSince,Number(latest.cursor)||0);
          initialized=true;
        }else{
          const result=await this.client.request("/api/realtime/broadcast",{method:"GET",query:{channel:this.name,since:this.broadcastSince}});
          for(const item of result.data||[]){this.broadcastSince=Math.max(this.broadcastSince,Number(item.id)||0);this.dispatchBroadcast(item.payload);}
        }
      }catch{}
      await new Promise(r=>setTimeout(r,300));
    }
  }
  async presencePoll(){
    while(!this.closed){
      try{
        const {data}=await this.client.request("/api/realtime/presence",{method:"GET",query:{channel:this.name}});
        this.presence=data||{};
        for(const h of this.handlers.filter(x=>x.type==="presence"&&x.filter.event==="sync"))h.callback?.();
      }catch{}
      try{if(this.presence[this.client.userId])await this.track(this.presence[this.client.userId])}catch{}
      await new Promise(r=>setTimeout(r,5000));
    }
  }
  unsubscribe(){this.closed=true;this.status="CLOSED";if(this.bc)this.bc.close();this.bc=null;return Promise.resolve("ok");}
}

class Client {
  constructor(baseUrl,anonKey){
    this.baseUrl=String(baseUrl||"").replace(/\/$/,"");
    this.anonKey=anonKey||"";
    this.realtimeCache=new Map();
    this.listeners=new Set();
    this.refreshPromise=null;
    this.session=parse(localStorage.getItem(SESSION_KEY),null);
    this.userId=this.session?.user?.id||null;
    if(typeof window!=="undefined")window.addEventListener("storage",event=>{
      if(event.key!==SESSION_KEY)return;
      const next=parse(event.newValue,null);
      if(next)this.setLocalSession(next,"TOKEN_REFRESHED");
      else this.clearSession("SIGNED_OUT");
    });
    this.auth={
      getSession:async()=>{this.syncStoredSession();return {data:{session:this.session},error:null}},
      setSession:async(s)=>{try{if(!s?.access_token||!s?.refresh_token)throw new Error("A valid access and refresh token are required.");const claims=decodeJwt(s.access_token);const user={id:claims.sub,app_metadata:claims.app_metadata||{},user_metadata:claims.user_metadata||{},aud:"authenticated",role:"authenticated"};this.setLocalSession({access_token:s.access_token,refresh_token:s.refresh_token,token_type:"bearer",expires_in:900,expires_at:claims.exp||Math.floor(Date.now()/1000)+900,user},"SIGNED_IN");return {data:{session:this.session,user:this.session?.user},error:null}}catch(e){return {data:{session:null},error:{message:e.message}}}},
      refreshSession:async()=>{
        const originalRefreshToken=this.session?.refresh_token;
        const refresh=async()=>{
          this.syncStoredSession();
          if(this.session?.refresh_token&&this.session.refresh_token!==originalRefreshToken)return {data:{session:this.session},error:null};
          const starting=this.session;
          if(!starting?.refresh_token)return {data:{session:null},error:{message:"No refresh token"}};
          try{
            const r=await this.request("/api/auth",{method:"POST",body:{action:"refresh",refresh_token:starting.refresh_token}});
            const latest=this.readStoredSession();
            if(!latest||latest.refresh_token!==starting.refresh_token){
              if(latest)this.setLocalSession(latest,"TOKEN_REFRESHED");
              return latest?{data:{session:latest},error:null}:{data:{session:null},error:{message:"Session changed while refreshing."}};
            }
            this.setLocalSession(r.session,"TOKEN_REFRESHED");
            return {data:{session:this.session},error:null};
          }catch(e){
            const latest=this.readStoredSession();
            if(latest&&latest.refresh_token!==starting.refresh_token){
              this.setLocalSession(latest,"TOKEN_REFRESHED");
              return {data:{session:latest},error:null};
            }
            // A temporary network/server failure must never erase a valid saved login.
            // Only a definitive unauthorized response may clear the unchanged token.
            const accessExpiry=Number(starting.expires_at||decodeJwt(starting.access_token||"").exp||0);
            if(e?.status===401&&latest?.refresh_token===starting.refresh_token&&accessExpiry<=Math.floor(Date.now()/1000))this.clearSession("SIGNED_OUT");
            return {data:{session:this.session},error:{message:e?.message||"Session refresh failed.",status:e?.status||0}};
          }
        };
        if(typeof navigator!=="undefined"&&navigator.locks?.request){
          try{return await navigator.locks.request("jtnaan-auth-session-refresh",refresh)}catch(e){return refresh()}
        }
        return refresh();
      },
      signOut:async()=>{
        const logout=async()=>{
          this.syncStoredSession();
          try{if(this.session?.refresh_token)await this.request("/api/auth",{method:"POST",body:{action:"logout",refresh_token:this.session.refresh_token}})}catch{}
          this.clearSession("SIGNED_OUT");
          return {error:null};
        };
        if(typeof navigator!=="undefined"&&navigator.locks?.request){
          try{return await navigator.locks.request("jtnaan-auth-session-refresh",logout)}catch(e){return logout()}
        }
        return logout();
      },
      updateUser:async(attributes)=>{try{const body={action:"profile",userMetadata:attributes?.data||{}};if(attributes?.password)body.newPassword=attributes.password;const r=await this.request("/api/auth",{method:"POST",body});if(this.session?.user){this.session.user.user_metadata={...this.session.user.user_metadata,...(attributes?.data||{})};this.persist();}return {data:{user:this.session?.user},error:null}}catch(e){return {data:{user:null},error:{message:e.message}}}},
      onAuthStateChange:(callback)=>{this.listeners.add(callback);return {data:{subscription:{unsubscribe:()=>this.listeners.delete(callback)}}}}
    };
    this.functions={invoke:async(name,options={})=>{try{const path=name==="worship-auth"?"/api/auth":name==="worship-access"?"/api/access":"/api/"+name;const data=await this.request(path,{method:"POST",body:options.body||{}});return {data,error:null}}catch(e){return {data:null,error:{message:e.message}}}}};
    this.storage={from:(bucket)=>this.storageBucket(bucket)};
  }
  readStoredSession(){return parse(localStorage.getItem(SESSION_KEY),null);}
  syncStoredSession(){const stored=this.readStoredSession();if(stored&&stored.refresh_token!==this.session?.refresh_token){this.session=stored;this.userId=stored?.user?.id||null;}else if(!stored&&this.session){this.session=null;this.userId=null;}return this.session;}
  persist(){localStorage.setItem(SESSION_KEY,json(this.session));this.userId=this.session?.user?.id||null;}
  setLocalSession(session,event){this.session=session||null;this.persist();for(const cb of this.listeners){try{cb(event,this.session)}catch{}}}
  clearSession(event){this.session=null;this.persist();for(const cb of this.listeners){try{cb(event,null)}catch{}}}
  async request(path,{method="GET",body,query}={}){
    if(path!=="/api/auth")this.syncStoredSession();
    // Refresh expiring access tokens before protected API calls. The refresh endpoint
    // itself is excluded so refreshSession cannot recursively refresh its own request.
    if(path!=="/api/auth"&&this.session?.refresh_token&&this.session?.access_token){
      let expiresAt=Number(this.session.expires_at||0);
      if(!expiresAt){try{expiresAt=Number(decodeJwt(this.session.access_token).exp||0)}catch{expiresAt=0}}
      if(expiresAt&&expiresAt<=Math.floor(Date.now()/1000)+60){
        if(!this.refreshPromise){
          this.refreshPromise=this.auth.refreshSession().then(({data,error})=>{
            if(error||!data?.session)throw new Error(error?.message||"Your session could not be refreshed. Please sign in again.");
            return data.session;
          }).finally(()=>{this.refreshPromise=null});
        }
        await this.refreshPromise;
      }
    }
    const url=new URL(this.baseUrl+path);
    if(query)for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
    const headers={"Content-Type":"application/json","apikey":this.anonKey};
    if(this.session?.access_token)headers.Authorization="Bearer "+this.session.access_token;
    const response=await fetch(url,{method,headers,body:body===undefined?undefined:json(body)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data?.error){const error=new Error(data?.error?.message||data?.error||("Request failed ("+response.status+")"));error.status=response.status;throw error;}
    return data;
  }
  from(table){return new Query(this,table);}
  schema(name){return {from:(table)=>new Query(this,table,name)}}
  channel(name,options){return new Channel(this,name,options)}
  removeChannel(channel){return channel?.unsubscribe?.()}
  storageBucket(bucket){
    const client=this;
    return {
      getPublicUrl(path){return {data:{publicUrl:client.baseUrl+"/api/storage/"+encodeURIComponent(bucket)+"/"+path.split("/").map(encodeURIComponent).join("/")}}},
      upload:async(path,file,options={})=>{try{const url=new URL(client.baseUrl+"/api/storage/"+encodeURIComponent(bucket)+"/"+path.split("/").map(encodeURIComponent).join("/"));const headers={Authorization:client.session?.access_token?"Bearer "+client.session.access_token:"", "X-Content-Type":options.contentType||file.type||"application/octet-stream","X-Upsert":String(!!options.upsert)};const res=await fetch(url,{method:"PUT",headers,body:file});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||"Upload failed");return {data,error:null}}catch(e){return {data:null,error:{message:e.message}}}},
      remove:async(paths)=>{try{const data=await client.request("/api/storage/remove",{method:"POST",body:{bucket,paths}});return {data,error:null}}catch(e){return {data:null,error:{message:e.message}}}}
    }
  }
}
export function createClient(url,anonKey){return new Client(url,anonKey)}
