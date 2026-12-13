const socket = io();
const $ = id => document.getElementById(id);
let code=null, playerId=null, state=null, myNumber=null, lastChatCount=0, toastTimer=null;
const phases={lobby:"待機中",submit:"数字を提出",arrange:"相談・並べ替え",reveal:"答え合わせ",stageResult:"ステージ結果",result:"最終結果"};
function toast(msg){$("toast").textContent=msg;$("toast").classList.remove("hidden");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.add("hidden"),2800);}
function showHomeForm(which){$("createForm").classList.toggle("hidden",which!=="create");$("joinForm").classList.toggle("hidden",which!=="join");}
$("showCreate").onclick=()=>showHomeForm("create"); $("showJoin").onclick=()=>showHomeForm("join");
function saveIdentity(id){playerId=id;localStorage.setItem("itoPlayerId",id);localStorage.setItem("itoRoomCode",code);}
$("createBtn").onclick=()=>{
  const name=$("createName").value.trim(); if(!name)return toast("プレイヤー名を入力してください。");
  socket.emit("createRoom",{name,roomName:$("roomName").value,stages:$("stages").value,submitSeconds:$("submitTime").value,discussSeconds:$("discussTime").value,privacy:$("privacy").value});
};
$("joinBtn").onclick=()=>{
  const name=$("joinName").value.trim(), c=$("joinCode").value.trim().toUpperCase();
  if(!name||c.length!==5)return toast("名前と5文字のルームコードを入力してください。");
  code=c;socket.emit("joinRoom",{code:c,name,playerId:localStorage.getItem("itoPlayerId")});
};
socket.on("created",d=>{code=d.code;saveIdentity(d.playerId);enterGame();});
socket.on("joined",d=>{code=d.code;saveIdentity(d.playerId);enterGame();});
socket.on("notice",toast);socket.on("roomClosed",msg=>{toast(msg);location.reload();});
socket.on("myCard",d=>{myNumber=d.number;if(state)render();});
function enterGame(){$("home").classList.add("hidden");$("game").classList.remove("hidden");$("roomCode").textContent=code;}
socket.on("state",s=>{state=s;if(!$("game").classList.contains("hidden"))render();});
function isHost(){return state&&state.hostId===playerId;}
function me(){return state?.players.find(p=>p.id===playerId);}
function avatarHTML(p){return p.avatar?`<img class="avatar" src="${p.avatar}" alt="">`:`<span class="avatar">${(p.name||"?").slice(0,1)}</span>`;}
function renderPlayers(target, compact=false){
  $(target).innerHTML=state.players.map((p,i)=>`<div class="player-chip">${avatarHTML(p)}<span>${escapeHtml(p.name)}${p.id===state.hostId?" 👑":""}</span><span class="status-dot ${p.connected?"":"off"}"></span>${p.id===playerId?'<small>あなた</small>':""}</div>`).join("");
}
function escapeHtml(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function render(){
  $("roomTitle").textContent=state.name;$("phasePill").textContent=phases[state.phase]||state.phase;
  $("stageLabel").textContent=`STAGE ${state.stage} / ${state.totalStages}`;$("topic").textContent=state.topic;
  $("topicBox").classList.toggle("hidden",state.phase==="lobby");
  $("memberCount").textContent=state.players.length;renderPlayers("playersSide");renderPlayers("playersLobby");renderPlayers("submitPlayers");
  $("roomLabel").textContent=state.settings.privacy==="public"?"PUBLIC ROOM":"PRIVATE ROOM";
  ["lobbyArea","submitArea","arrangeArea","revealArea","stageResultArea","finalArea"].forEach(id=>$(id).classList.add("hidden"));
  $( {lobby:"lobbyArea",submit:"submitArea",arrange:"arrangeArea",reveal:"revealArea",stageResult:"stageResultArea",result:"finalArea"}[state.phase]).classList.remove("hidden");
  $("hostSettings").classList.toggle("hidden",!isHost());$("waitingHost").classList.toggle("hidden",isHost());
  $("startBtn").disabled=state.players.length<3;
  $("submitBtn").disabled=!!me()?.submitted;$("submitStatus").textContent=me()?.submitted?"提出済みです。全員の提出を待っています。":"提出すると他の人には数字が見えません。";
  $("myNumber").textContent=myNumber??"—";
  $("hostConfirm").classList.toggle("hidden",!isHost());$("arrangeWait").classList.toggle("hidden",isHost());
  $("revealBtn").classList.toggle("hidden",!isHost());$("revealWait").classList.toggle("hidden",isHost());
  $("nextStageBtn").classList.toggle("hidden",!isHost());$("rematchControls").classList.toggle("hidden",!isHost());
  renderOrder();renderReveal();renderStageResult();renderFinal();renderChat();
  if(state.timerEndsAt){const left=Math.max(0,Math.ceil((state.timerEndsAt-Date.now())/1000));$("timerLabel").textContent=`相談時間 ${left}秒`;}else $("timerLabel").textContent="";
}
function renderOrder(){
  const list=$("orderList");
  if(!state.order.length){list.innerHTML=state.players.map((p,i)=>`<div class="order-item"><span>${i+1}</span><span class="order-name">${escapeHtml(p.name)}</span><span class="order-value">?</span></div>`).join("");}
  else list.innerHTML=state.order.map((x,i)=>`<div class="order-item"><span>${i+1}</span><span class="order-name">${escapeHtml(x.player.name)}</span><span class="order-value">?</span><button data-move="${i}" data-dir="-1">↑</button><button data-move="${i}" data-dir="1">↓</button></div>`).join("");
  list.querySelectorAll("[data-move]").forEach(b=>b.onclick=()=>{const ids=state.order.map(x=>x.playerId);const i=Number(b.dataset.move),j=Math.max(0,Math.min(ids.length-1,i+Number(b.dataset.dir)));[ids[i],ids[j]]=[ids[j],ids[i]];socket.emit("moveCard",{code,playerId:ids[i],to:j});});
}
function renderReveal(){
  const h=state.revealHistory||[], latest=h[h.length-1];
  $("revealCard").innerHTML=latest?`<small>${escapeHtml(latest.name)}</small><strong>${latest.value??"?"}</strong>`:`<span>次のカードを待っています</span>`;
  $("revealHistory").innerHTML=h.map(x=>`<span class="history-chip">${escapeHtml(x.name)}：<b>${x.value??"?"}</b></span>`).join("");
  $("revealBtn").textContent=`次のカードを公開（${state.revealIndex+1}/${state.players.length}）`;
}
function renderStageResult(){
  if(!state.stageResult)return;
  const ok=state.stageResult.success;
  $("stageResultIcon").textContent=ok?"🎉":"💦";$("stageResultTitle").textContent=ok?"ステージ成功！":"ステージ失敗…";
  $("stageResultText").textContent=ok?"全員の数字を小さい順に並べられました！":"順番が違っていました。気持ちを切り替えて次のステージへ！";
  $("nextStageBtn").textContent=state.stage>=state.totalStages?"最終結果を見る":"次のステージへ";
}
function renderFinal(){
  const rounds=state.results?.rounds||[], wins=rounds.filter(x=>x.success).length;
  $("finalSummary").innerHTML=`<div class="summary-cards"><div class="summary-card"><strong>${wins}/${rounds.length}</strong><span>成功ステージ</span></div><div class="summary-card"><strong>${rounds.length?Math.round(wins/rounds.length*100):0}%</strong><span>成功率</span></div></div>`;
  const stats=state.results?.playerStats||{};
  $("statsTable").innerHTML=`<table class="stats-table"><tr><th>プレイヤー</th><th>参加</th><th>成功ステージ</th><th>成功率</th></tr>${Object.values(stats).map(s=>`<tr><td>${escapeHtml(s.name)}</td><td>${s.participated}</td><td>${s.successfulStages}</td><td>${s.participated?Math.round(s.successfulStages/s.participated*100):0}%</td></tr>`).join("")}</table>`;
}
function renderChat(){
  const log=$("chatLog"), chats=state.chat||[];
  if(chats.length!==lastChatCount){log.innerHTML=chats.map(m=>`<div class="chat-msg"><b>${escapeHtml(m.name)}</b>${escapeHtml(m.text)}</div>`).join("");log.scrollTop=log.scrollHeight;lastChatCount=chats.length;}
}
$("startBtn").onclick=()=>socket.emit("startGame",{code});
$("submitBtn").onclick=()=>{socket.emit("submitCard",{code});$("submitBtn").disabled=true;};
$("confirmBtn").onclick=()=>socket.emit("confirmOrder",{code,order:state.order.map(x=>x.playerId)});
$("revealBtn").onclick=()=>socket.emit("revealNext",{code});
$("nextStageBtn").onclick=()=>{myNumber=null;socket.emit("nextStage",{code});};
$("rematchBtn").onclick=()=>{myNumber=null;socket.emit("rematch",{code,stages:$("rematchStages").value});};
$("copyCode").onclick=()=>navigator.clipboard?.writeText(code).then(()=>toast("ルームコードをコピーしました。")).catch(()=>toast(`ルームコード：${code}`));
$("chatForm").onsubmit=e=>{e.preventDefault();const text=$("chatInput").value.trim();if(text){socket.emit("chat",{code,text});$("chatInput").value="";}};
$("chatInput").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("chatForm").requestSubmit();}};
$("leaveBtn").onclick=()=>{if(confirm("部屋から退出しますか？")){socket.emit("leaveRoom",{code});localStorage.removeItem("itoRoomCode");location.reload();}};
$("dissolveBtn").onclick=()=>{if(confirm("全員の部屋を解散しますか？"))socket.emit("dissolve",{code});};
window.addEventListener("beforeunload",()=>{});
