'use strict';
// Same game protocol over a hosted HTTP relay. Local Node hosting keeps WebSockets.
class CloudConnection {
  constructor(code){this.code=code;this.readyState=0;this.queue=[];this.cursor=0;this.peers=new Map();this.lastSnapshot='';this.errors=0;this.connect();}
  async connect(){
    try{
      const response=await fetch('/api/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:this.code})});
      const data=await response.json();if(!response.ok)throw new Error(data.error);
      this.token=data.token;this.id=data.welcome.id;this.host=data.welcome.host;this.cursor=data.cursor;this.readyState=1;
      data.welcome.players.forEach(p=>this.peers.set(p.id,p.name));
      this.emit(data.welcome);if(data.snapshot){this.emit(data.snapshot);this.lastSnapshot=JSON.stringify(data.snapshot);}
      this.timer=setTimeout(()=>this.poll(),100);
    }catch(error){this.onerror?.(error);this.close();}
  }
  emit(m){this.onmessage?.({data:JSON.stringify(m)});}
  send(text){
    const m=JSON.parse(text);
    // Only the latest motion and world snapshot are needed each exchange.
    if(['state','snap'].includes(m.t)){const previous=this.queue.findIndex(v=>v.t===m.t);if(previous>=0)this.queue.splice(previous,1);}
    if(this.queue.length<40)this.queue.push(m);
  }
  async poll(){
    if(this.readyState!==1)return;
    const messages=this.queue.splice(0,40);
    try{
      const response=await fetch('/api/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:this.code,id:this.id,token:this.token,cursor:this.cursor,messages})});
      if(!response.ok)throw new Error('Expedition connection failed.');
      const data=await response.json();this.errors=0;
      if(this.readyState!==1)return;
      if(data.host!==this.host){this.host=data.host;this.emit({t:'host',id:data.host});}
      const seen=new Set();
      for(const p of data.players){if(p.id===this.id)continue;seen.add(p.id);
        if(!this.peers.has(p.id))this.emit({t:'join',id:p.id,name:p.name,color:p.color});
        else if(this.peers.get(p.id)!==p.name)this.emit({t:'name',id:p.id,name:p.name});
        this.peers.set(p.id,p.name);if(p.state)this.emit(JSON.parse(p.state));
      }
      for(const id of this.peers.keys())if(!seen.has(id)){this.emit({t:'leave',id});this.peers.delete(id);}
      if(data.snapshot&&data.host!==this.id){const key=JSON.stringify(data.snapshot);if(key!==this.lastSnapshot){this.lastSnapshot=key;this.emit(data.snapshot);}}
      data.events.forEach(m=>this.emit(m));this.cursor=data.cursor;
    }catch(error){
      if(++this.errors>=5){this.onerror?.(error);this.close();return;}
      // Preserve actions until delivery; motion can be reconstructed next frame.
      this.queue.unshift(...messages.filter(m=>!['state','snap'].includes(m.t)));
    }
    if(this.readyState===1)this.timer=setTimeout(()=>this.poll(),document.hidden?700:100);
  }
  close(){
    if(this.readyState===3)return;this.readyState=3;clearTimeout(this.timer);
    if(this.token)fetch('/api/leave',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:this.code,id:this.id,token:this.token}),keepalive:true}).catch(()=>{});
    this.onclose?.();
  }
}
addEventListener('pagehide',()=>{if(typeof net!=='undefined'&&net.ws instanceof CloudConnection)net.ws.close();});
