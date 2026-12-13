const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
app.get("/", (_, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/style.css", (_, res) => res.sendFile(path.join(__dirname, "style.css")));
app.get("/app.js", (_, res) => res.sendFile(path.join(__dirname, "app.js")));
app.get("/health", (_, res) => res.json({ ok: true }));

const rooms = new Map();
const topics = [
  "子どもに人気のもの", "高級なもの", "テンションが上がること", "怖いもの",
  "便利なもの", "強そうなもの", "旅行で行きたい場所", "人生で大切なもの",
  "ેલી美味しい食べ物", "学校にあるもの", "かっこいい職業", "休日にしたいこと",
  "もらって嬉しいもの", "長く続けたい趣味", "世界で有名なもの"
];

const makeCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
};
const shuffle = a => [...a].sort(() => Math.random() - 0.5);
const clean = (v, n=30) => String(v ?? "").trim().slice(0, n);
const publicPlayer = p => ({ id:p.id, name:p.name, avatar:p.avatar, joined:p.joined, connected:p.connected, submitted:!!p.submitted });
function snapshot(room) {
  return {
    code: room.code, name: room.name, phase: room.phase, hostId: room.hostId,
    settings: room.settings, topic: room.topic, stage: room.stage, totalStages: room.totalStages,
    players: room.players.map(publicPlayer),
    submittedCount: room.players.filter(p=>p.submitted).length,
    order: room.phase === "arrange" || room.phase === "reveal" || room.phase === "stageResult" || room.phase === "result"
      ? room.order.map(id => ({ playerId:id, player: publicPlayer(room.players.find(p=>p.id===id) || {id,name:"退出したプレイヤー",avatar:"",joined:0,connected:false}), value: room.players.find(p=>p.id===id)?.card ?? null }))
      : [],
    revealIndex: room.revealIndex, revealHistory: room.revealHistory,
    stageResult: room.stageResult, results: room.results, chat: room.chat.slice(-100)
  };
}
function emitRoom(room) { io.to(room.code).emit("state", snapshot(room)); }
function playerBySocket(room, socketId) { return room.players.find(p=>p.socketId===socketId); }
function playerById(room, id) { return room.players.find(p=>p.id===id); }
function errorTo(socket, msg) { socket.emit("notice", msg); }
function hostOnly(socket, room) {
  if (room.hostId !== playerBySocket(room, socket.id)?.id) { errorTo(socket, "ホストのみ操作できます。"); return false; }
  return true;
}
function addChat(room, player, message) {
  const text = clean(message, 300);
  if (!text) return;
  room.chat.push({ id:crypto.randomUUID(), name:player.name, avatar:player.avatar, text, at:Date.now() });
  if (room.chat.length > 300) room.chat.shift();
}

io.on("connection", socket => {
  socket.on("createRoom", data => {
    const code = makeCode();
    const id = crypto.randomUUID();
    const player = { id, socketId:socket.id, name:clean(data.name,18)||"プレイヤー1", avatar:clean(data.avatar,500000), joined:Date.now(), connected:true, card:null, submitted:false };
    const room = {
      code, name:clean(data.roomName,30)||"itoの部屋", hostId:id, players:[player], phase:"lobby",
      settings:{ stages:Math.max(1,Math.min(10,Number(data.stages)||5)), submitSeconds:Math.max(0,Math.min(300,Number(data.submitSeconds)||0)), discussSeconds:Math.max(0,Math.min(600,Number(data.discussSeconds)||0)), privacy:data.privacy==="public"?"public":"private" },
      totalStages:Math.max(1,Math.min(10,Number(data.stages)||5)), stage:1, topic:clean(data.topic,60)||topics[Math.floor(Math.random()*topics.length)],
      order:[], revealIndex:0, revealHistory:[], stageResult:null, results:{ rounds:[], playerStats:{} }, chat:[], timerEndsAt:null, timer:null
    };
    rooms.set(code, room);
    socket.join(code);
    socket.emit("created", {code, playerId:id});
    emitRoom(room);
  });

  socket.on("joinRoom", data => {
    const code = clean(data.code,5).toUpperCase();
    const room = rooms.get(code);
    if (!room) return errorTo(socket, "ルームが見つかりません。コードを確認してください。");
    let player = room.players.find(p=>p.id===data.playerId);
    if (player) {
      player.socketId = socket.id; player.connected = true; socket.join(code);
      socket.emit("joined", {code, playerId:player.id, reconnected:true});
      emitRoom(room); return;
    }
    if (room.phase !== "lobby") return errorTo(socket, "ゲーム開始後は新しい参加者を追加できません。");
    if (room.players.length >= 50) return errorTo(socket, "この部屋は満員です（最大50人）。");
    player = { id:crypto.randomUUID(), socketId:socket.id, name:clean(data.name,18)||"プレイヤー", avatar:clean(data.avatar,500000), joined:Date.now(), connected:true, card:null, submitted:false };
    room.players.push(player); socket.join(code);
    socket.emit("joined", {code, playerId:player.id, reconnected:false});
    addChat(room, player, "が参加しました");
    emitRoom(room);
  });

  socket.on("updateProfile", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||room.phase!=="lobby") return;
    const p=playerBySocket(room,socket.id); if(!p) return;
    p.name=clean(data.name,18)||p.name; p.avatar=clean(data.avatar,500000); emitRoom(room);
  });

  socket.on("startGame", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||!hostOnly(socket,room)) return;
    if(room.phase!=="lobby") return;
    if(room.players.length<3) return errorTo(socket,"ゲーム開始には3人以上必要です。");
    room.totalStages=room.settings.stages; room.stage=1; room.phase="submit"; startStage(room); emitRoom(room);
  });

  function startStage(room) {
    room.topic = room.nextTopic || room.topic;
    room.nextTopic = null;
    room.players.forEach(p=>{
      p.card=1+Math.floor(Math.random()*100); p.submitted=false;
      if(p.socketId) io.to(p.socketId).emit("myCard", { number:p.card });
    });
    room.order=[]; room.revealIndex=0; room.revealHistory=[]; room.stageResult=null; room.timerEndsAt=null;
    if(room.timer) clearTimeout(room.timer); room.timer=null;
  }

  socket.on("submitCard", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||room.phase!=="submit") return;
    const p=playerBySocket(room,socket.id); if(!p) return;
    p.submitted=true;
    if(room.players.every(x=>x.submitted)) {
      room.phase="arrange";
      room.order = room.players.map(x=>x.id);
      if(room.settings.discussSeconds>0) {
        room.timerEndsAt=Date.now()+room.settings.discussSeconds*1000;
        room.timer=setTimeout(()=>{ room.timerEndsAt=null; emitRoom(room); },room.settings.discussSeconds*1000);
      }
    }
    emitRoom(room);
  });

  socket.on("moveCard", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||room.phase!=="arrange") return;
    const p=playerBySocket(room,socket.id); if(!p) return;
    const from=room.order.indexOf(data.playerId);
    const to=Math.max(0,Math.min(room.players.length-1,Number(data.to)));
    if(from<0) room.order.push(data.playerId);
    else { const [id]=room.order.splice(from,1); room.order.splice(to,0,id); }
    emitRoom(room);
  });

  socket.on("confirmOrder", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||!hostOnly(socket,room)||room.phase!=="arrange") return;
    const ids=Array.isArray(data.order)?data.order.filter(id=>room.players.some(p=>p.id===id)):[];
    room.order=[...new Set(ids)];
    room.players.forEach(p=>{ if(!room.order.includes(p.id)) room.order.push(p.id); });
    room.phase="reveal"; room.revealIndex=0; room.revealHistory=[];
    if(room.timer) clearTimeout(room.timer); room.timer=null; room.timerEndsAt=null;
    emitRoom(room);
  });

  socket.on("revealNext", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||!hostOnly(socket,room)||room.phase!=="reveal") return;
    if(room.revealIndex<room.order.length) {
      const id=room.order[room.revealIndex], p=playerById(room,id);
      room.revealHistory.push({playerId:id, name:p?.name||"退出したプレイヤー", value:p?.card??null});
      room.revealIndex++;
    }
    if(room.revealIndex>=room.order.length) {
      const vals=room.order.map(id=>playerById(room,id)?.card??null);
      const success=vals.every((v,i)=>v!==null&&(i===0||vals[i-1]<=v));
      room.stageResult={success, values:vals};
      room.results.rounds.push({stage:room.stage, success});
      room.players.forEach(p=>{
        const s=room.results.playerStats[p.id] ||= {name:p.name, participated:0, submitted:0, successfulStages:0};
        s.name=p.name; s.participated++; s.submitted++; if(success) s.successfulStages++;
      });
      room.phase="stageResult";
    }
    emitRoom(room);
  });

  socket.on("nextStage", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||!hostOnly(socket,room)||room.phase!=="stageResult") return;
    if(room.stage>=room.totalStages) { room.phase="result"; emitRoom(room); return; }
    room.stage++; room.phase="submit";
    room.topic=clean(data.topic,60)||topics[Math.floor(Math.random()*topics.length)];
    startStage(room); emitRoom(room);
  });

  socket.on("rematch", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room||!hostOnly(socket,room)||room.phase!=="result") return;
    room.settings.stages=Math.max(1,Math.min(10,Number(data.stages)||room.settings.stages));
    room.totalStages=room.settings.stages; room.stage=1; room.results={rounds:[],playerStats:{}};
    room.players.forEach(p=>{p.card=null;p.submitted=false;});
    room.topic=clean(data.topic,60)||topics[Math.floor(Math.random()*topics.length)];
    room.phase="submit"; startStage(room); emitRoom(room);
  });

  socket.on("chat", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room) return;
    const p=playerBySocket(room,socket.id); if(!p) return;
    addChat(room,p,data.text); emitRoom(room);
  });

  socket.on("dissolve", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room) return;
    const p=playerBySocket(room,socket.id); if(!p) return;
    io.to(room.code).emit("roomClosed","部屋が解散されました。");
    if(room.timer) clearTimeout(room.timer); rooms.delete(room.code);
  });

  socket.on("leaveRoom", data => {
    const room=rooms.get(clean(data.code,5).toUpperCase()); if(!room) return;
    const p=playerBySocket(room,socket.id); if(!p) return;
    room.players=room.players.filter(x=>x.id!==p.id);
    socket.leave(room.code);
    if(room.players.length===0) { if(room.timer) clearTimeout(room.timer); rooms.delete(room.code); return; }
    if(room.hostId===p.id) room.hostId=room.players.sort((a,b)=>a.joined-b.joined)[0].id;
    room.order=room.order.filter(id=>id!==p.id);
    if(room.phase==="lobby") addChat(room,p, "が退出しました");
    emitRoom(room);
  });

  socket.on("disconnect", () => {
    for(const room of rooms.values()) {
      const p=playerBySocket(room,socket.id); if(!p) continue;
      p.connected=false;
      if(room.players.length===1) { if(room.timer) clearTimeout(room.timer); rooms.delete(room.code); }
      else emitRoom(room);
    }
  });
});

const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log(`ito-online listening on ${PORT}`));
