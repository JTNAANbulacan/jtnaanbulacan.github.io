/* JTNAAN hybrid live sync: direct WebRTC data channel with cloud broadcast fallback.
   This is optional transport only; it does not replace accounts, database storage, or cloud sync. */
(function(){
  const sessions=new Map();
  const key=(role,sid)=>role+":"+sid;
  const makeId=()=>window.crypto?.randomUUID?window.crypto.randomUUID():(Date.now().toString(36)+Math.random().toString(36).slice(2));
  const rtcConfig={iceServers:[{urls:"stun:stun.l.google.com:19302"}]};
  function start(role,db,sessionId,onData,onStatus){
    if(!db||!sessionId||!window.RTCPeerConnection){onStatus?.("Direct link unavailable · cloud sync active");return null;}
    stop(role,sessionId);
    const id=makeId(),peers=new Map(),orphanCandidates=new Map();
    const channel=db.channel("jtnaan-rtc-"+sessionId,{config:{broadcast:{self:false}}});
    const state={role,db,sessionId,id,channel,peers,orphanCandidates,onData,onStatus,helloTimer:null,stopped:false};
    sessions.set(key(role,sessionId),state);
    const status=value=>{if(!state.stopped)onStatus?.(value)};
    const signal=async(to,kind,data)=>{
      if(state.stopped)return;
      try{await channel.send({type:"broadcast",event:"rtc",payload:{from:id,to,role,kind,data,at:Date.now()}})}
      catch(_){status("Direct link signaling unavailable · cloud sync active")}
    };
    function closePeer(peerId){
      const peer=peers.get(peerId);
      if(peer){try{peer.pc.close()}catch(_){}peers.delete(peerId)}
    }
    function attachDataChannel(peer,dc){
      peer.dc=dc;
      dc.onopen=()=>{peer.negotiating=false;status("Direct device link connected")};
      dc.onclose=()=>{if(role==="viewer")status("Direct link reconnecting · cloud sync active")};
      dc.onerror=()=>status("Direct link interrupted · cloud sync active");
      dc.onmessage=e=>{
        try{const value=JSON.parse(e.data);onData?.(value)}
        catch(err){console.warn("JTNAAN direct sync message could not be read",err)}
      };
    }
    function makePeer(peerId,initiator){
      closePeer(peerId);
      const pc=new RTCPeerConnection(rtcConfig),peer={pc,dc:null,pendingCandidates:[],negotiating:true};
      peers.set(peerId,peer);
      const orphan=orphanCandidates.get(peerId)||[];
      peer.pendingCandidates.push(...orphan);orphanCandidates.delete(peerId);
      pc.onicecandidate=e=>{if(e.candidate)void signal(peerId,"candidate",e.candidate)};
      pc.onconnectionstatechange=()=>{
        if(pc.connectionState==="connected")status("Direct device link connected");
        else if(pc.connectionState==="failed"||pc.connectionState==="closed"){
          closePeer(peerId);
          if(role==="viewer")status("Direct link unavailable · cloud sync active");
        }else if(pc.connectionState==="disconnected"&&role==="viewer")status("Direct link reconnecting · cloud sync active");
      };
      if(initiator)attachDataChannel(peer,pc.createDataChannel("jtnaan-live-state",{ordered:true}));
      else pc.ondatachannel=e=>attachDataChannel(peer,e.channel);
      return peer;
    }
    async function flushCandidates(peer){
      if(!peer.pc.remoteDescription)return;
      const queued=peer.pendingCandidates.splice(0);
      for(const candidate of queued){try{await peer.pc.addIceCandidate(candidate)}catch(e){console.warn("JTNAAN ICE candidate rejected",e)}}
    }
    async function handleSignal(message){
      if(!message||message.to!==id||!message.from||message.from===id)return;
      const peerId=message.from;
      try{
        if(role==="viewer"&&message.kind==="ready"){
          const existing=peers.get(peerId);
          if(existing&&(existing.negotiating||["connected","connecting"].includes(existing.pc.connectionState)))return;
          const peer=makePeer(peerId,true);
          const offer=await peer.pc.createOffer();
          await peer.pc.setLocalDescription(offer);
          await signal(peerId,"offer",peer.pc.localDescription);
          status("Direct link negotiating · cloud sync active");
          return;
        }
        if(role==="presenter"&&message.kind==="offer"){
          const existing=peers.get(peerId);
          if(existing&&(existing.negotiating||["connected","connecting"].includes(existing.pc.connectionState)))return;
          const peer=makePeer(peerId,false);
          await peer.pc.setRemoteDescription(message.data);
          await flushCandidates(peer);
          const answer=await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          await signal(peerId,"answer",peer.pc.localDescription);
          return;
        }
        if(message.kind==="candidate"){
          const peer=peers.get(peerId);
          if(!peer){const queued=orphanCandidates.get(peerId)||[];queued.push(message.data);orphanCandidates.set(peerId,queued);return}
          if(peer.pc.remoteDescription){try{await peer.pc.addIceCandidate(message.data)}catch(e){console.warn("JTNAAN ICE candidate rejected",e)}}
          else peer.pendingCandidates.push(message.data);
          return;
        }
        const peer=peers.get(peerId);
        if(role==="viewer"&&message.kind==="answer"&&peer){
          await peer.pc.setRemoteDescription(message.data);
          await flushCandidates(peer);
        }
      }catch(e){
        console.warn("JTNAAN direct sync negotiation failed",e);
        status("Direct link unavailable · cloud sync active");
        if(role==="viewer")closePeer(peerId);
      }
    }
    channel.on("broadcast",{event:"rtc"},({payload})=>{
      if(!payload||payload.from===id)return;
      if(role==="presenter"&&payload.kind==="hello"&&payload.to==="*"){
        void signal(payload.from,"ready",{});
        return;
      }
      void handleSignal(payload);
    });
    channel.subscribe(s=>{
      if(s!=="SUBSCRIBED")return;
      if(role==="viewer"){
        status("Cloud sync connected · checking for direct device link");
        const hello=()=>{void channel.send({type:"broadcast",event:"rtc",payload:{from:id,to:"*",role,kind:"hello",data:{},at:Date.now()}})};
        hello();state.helloTimer=setInterval(hello,2500);
      }else status("Cloud signaling ready · waiting for team devices");
    });
    return state;
  }
  function stop(role,sessionId){
    for(const [k,state] of sessions){
      if((!role||state.role===role)&&(!sessionId||state.sessionId===sessionId)){
        state.stopped=true;if(state.helloTimer)clearInterval(state.helloTimer);
        for(const peer of state.peers.values()){try{peer.pc.close()}catch(_){}}
        state.peers.clear();state.orphanCandidates.clear();
        try{state.db.removeChannel(state.channel)}catch(_){}
        sessions.delete(k);
      }
    }
  }
  window.JTNAANRTC={
    startPresenter:(db,sid,onStatus)=>start("presenter",db,sid,null,onStatus),
    startViewer:(db,sid,onData,onStatus)=>start("viewer",db,sid,onData,onStatus),
    send:(sid,value)=>{
      const state=sessions.get(key("presenter",sid));if(!state)return 0;
      let raw;try{raw=JSON.stringify(value)}catch(_){return 0}
      let sent=0;
      for(const peer of state.peers.values())if(peer.dc?.readyState==="open"){try{peer.dc.send(raw);sent++}catch(_){}}
      return sent;
    },
    stop
  };
  window.addEventListener("beforeunload",()=>stop());
})();