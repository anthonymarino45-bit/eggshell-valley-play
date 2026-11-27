// Eggshell Valley multiplayer client.
//
// Loaded before the main game script. Everything here runs at call time, so it can use the
// game's globals (P, enemies, worldEggs, companions, makePlayer, buildDino, ...).
//
// Model: the room "host" simulates the shared world (wild dinos, eggs, day/night) and sends
// snapshots. Other players render those as proxies (enemy.remote === true) and send their
// hits and egg grabs to the host. Everyone streams their own explorer and dino pack.
'use strict';

let ROOM = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 6);
const net = { on: false, ws: null, id: null, host: null, players: new Map(), sendT: 0, snapT: 0, seq: 0 };
let myName = 'Explorer';
try { myName = localStorage.getItem('ev_name') || myName; } catch (e) {}

const isHost = () => !net.on || net.host === net.id;
const newId = () => (net.id || 'L') + '-' + (++net.seq);
const r2 = v => Math.round(v * 100) / 100;
function netSend(m) { if (net.on && net.ws && net.ws.readyState === 1) net.ws.send(JSON.stringify(m)); }

// ---------- connection ----------
async function netConnect() {
  let hosted=false;
  try { const r=await fetch('/api/transport');if(r.ok)hosted=(await r.json()).transport==='poll'; } catch {}
  return new Promise((resolve, reject) => {
  if (!/^https?:$/.test(location.protocol)) { reject(new Error('Start the game server to play with friends. Solo play still works.')); return; }
  let ws;
  try { ws = hosted ? new CloudConnection(ROOM) : new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?room=' + encodeURIComponent(ROOM)); }
  catch (e) { reject(new Error('Cannot connect. Please try again.')); return; }
  net.ws = ws;
  setNetStatus('Connecting…');
  let welcomed = false;
  const timer = setTimeout(() => { if (!welcomed) { ws.close(); reject(new Error('Connection timed out. Please try again.')); } }, 12000);
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'full' || m.t === 'missing') { clearTimeout(timer); reject(new Error(m.t === 'full' ? 'That expedition is full (8 explorers).' : 'That join code has expired. Ask your friend to host again.')); return; }
    onNet(m);
    if (m.t === 'welcome') { welcomed = true; clearTimeout(timer); resolve(); }
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    clearTimeout(timer);
    if (!welcomed) reject(new Error('Could not connect to that expedition. Try again.'));
    const was = net.on;
    net.on = false; net.ws = null;
    for (const id of [...net.players.keys()]) removeRemote(id);
    // Anything we were only mirroring becomes ours to simulate.
    enemies.forEach(e => { if (e.remote) { e.remote = false; e.target = null; } });
    setNetStatus('Single player');
    if (was && state !== 'title') toast('Connection lost. Your expedition continues solo. Friends need a new room to rejoin.', 'bad');
  };
  });
}
function setNetStatus(text) { const el = $('netStatus'); if (el) el.textContent = text; updateNetInfo(); }
function onlineSummary() { const n = net.players.size + 1; return `Online · room "${ROOM}" · ${n} explorer${n > 1 ? 's' : ''} here`; }
function updateNetInfo() {
  const el = $('netInfo'); if (!el) return;
  el.hidden = !net.on;
  if (net.on) { const n = net.players.size + 1; el.textContent = `Join code: ${ROOM} · ${n}/8 explorers`; }
  const badge = $('inviteBadge'); if (badge) badge.hidden = !net.on;
  const code = $('roomCode'); if (code) code.textContent = ROOM;
}
function setMyName(n) {
  myName = String(n || '').replace(/[<>&"]/g, '').trim().slice(0, 16) || 'Explorer';
  try { localStorage.setItem('ev_name', myName); } catch (e) {}
  netSend({ t: 'name', name: myName });
}

// ---------- messages ----------
function onNet(m) {
  switch (m.t) {
    case 'welcome': {
      net.on = true; net.id = m.id; net.host = m.host;
      if (m.color) PM.shirt.color.set(m.color);
      for (const p of m.players) addRemote(p);
      if (!isHost()) {
        // The host's world replaces ours.
        enemies.slice().forEach(removeEnemy);
        worldEggs.slice().forEach(removeEgg);
        bossAlive = null;
      } else {
        enemies.forEach(e => { if (!e.id) e.id = newId(); });
        worldEggs.forEach(g => { if (!g.id) g.id = newId(); });
      }
      netSend({ t: 'name', name: myName });
      setNetStatus(onlineSummary());
      break;
    }
    case 'full': setNetStatus('That room is full (8 players). Playing solo.'); break;
    case 'join':
      addRemote(m);
      if (state !== 'title') toast(`${m.name} joined the valley!`, 'good');
      setNetStatus(onlineSummary());
      break;
    case 'leave': {
      const p = net.players.get(m.id);
      if (p && state !== 'title') toast(`${p.name} left the valley.`);
      removeRemote(m.id);
      setNetStatus(onlineSummary());
      break;
    }
    case 'name': {
      const p = net.players.get(m.id);
      if (p) { p.name = m.name; p.tag.textContent = m.name; }
      break;
    }
    case 'host':
      net.host = m.id;
      if (isHost()) {
        enemies.forEach(e => { if (e.remote) { e.remote = false; e.target = null; e.retarget = 0; } });
        if (state !== 'title') toast("The host left, so you're hosting the valley now.");
      } else enemies.forEach(e => { e.remote=true; e.target=null; e.nx=e.x; e.nz=e.z; e.nf=e.face; });
      updateNetInfo();
      break;
    case 'state': remoteState(m); break;
    case 'snap': if (!isHost()) applySnap(m); break;
    case 'storyEvent': if (isHost()) {
      const accepted=storyApplyEvent(m.event, m.data);
      if(m.event==='beacon') netSend({t:'storyRepair',to:m.from,id:m.data,accepted});
    } break;
    case 'storyRepair': if(m.from===net.host) finishBeaconRepair(m.id,m.accepted); break;
    case 'storyState': if (!isHost()) storyReceive(m.story); break;
    case 'hit':
      if (isHost()) {
        const e = enemies.find(x => x.id === m.id && !x.remote);
        const src = net.players.get(m.from) || { x: m.x, z: m.z };
        // A "hit" can also carry food for a knocked-out dino, or sleepiness (torpor) from a blunt hit.
        if (e && m.feed) { if (['berry', 'meat', 'cooked', 'kibble', 'tonic'].includes(m.food)) feedEnemy(e, m.food, src); }
        else if (e) hitEnemy(e, m.dmg, src, true, Math.max(0, Math.min(60, +m.tp || 0)));
      }
      break;
    case 'hurt':
      if (m.sid) { const s = SV.mine.find(q => q.id === m.sid); if (s) damageStructure(s, Math.max(0, Math.min(200, +m.dmg || 0))); break; }
      if (state === 'play' && P.alive) hurtPlayer(m.dmg, { x: m.ex, z: m.ez });
      break;
    case 'takeEgg':
      if (isHost()) {
        const g = worldEggs.find(x => x.id === m.id);
        if (g) { removeEgg(g); netSend({ t: 'eggOk', to: m.from, sp: g.sp }); }
        else netSend({ t: 'eggNo', to: m.from });
      }
      break;
    case 'eggOk': gotEgg(m.sp); break;
    case 'eggNo': toast('Someone else grabbed that egg first!'); break;
    case 'dead': {
      const e = enemies.find(x => x.id === m.id);
      if (m.tamed) { // the dino joined someone's pack rather than dying
        if (e) { hearts(e.x, e.y + 2, e.z, 4); removeEnemy(e); }
        if (m.by === net.id && WILD[m.key]) finishTame(m.key, m.x, m.z, m.lvl);
        break;
      }
      if (e) { killFx(e); removeEnemy(e); } else dropMeat(m.x, m.z, m.meat);
      if (m.by === net.id) killRewards(null);
      if (m.boss) { goal('boss'); toast('The Grimtooth is down! The valley feels safer.', 'good'); SFX.dawn(); }
      break;
    }
  }
}

// ---------- the host's world, mirrored ----------
function applySnap(m) {
  if (m.story) storyReceive(m.story);
  if (m.day !== day) { if (m.day === day + 1) onDawn(); else day = m.day; }
  dayT = m.dt;
  const seen = new Set();
  for (const [id, key, x, z, f, hp, mh, fl, tp, tm, lvl] of m.e) {
    if (!WILD[key]) continue;
    seen.add(id);
    let e = enemies.find(q => q.id === id);
    if (!e) { e = createEnemy(key, x, z, { remote: true, id, night: !!(fl & 2), alpha: !!(fl & 8), lvl: lvl || 1 }); e.face = f; }
    e.nx = x; e.nz = z; e.nf = f; e.hp = hp; e.maxHp = mh;
    e.ko = !!(fl & 4); e.torpor = tp || 0; e.tame = tm || 0;
    if ((fl & 1) && !(e.lunge > 0)) { e.lunge = .3; e.D.mouth = 1; }
  }
  for (const e of enemies.slice()) if (e.remote && !seen.has(e.id)) removeEnemy(e);
  const eggs = new Set();
  for (const [id, sp, x, z] of m.g) { eggs.add(id); if (!worldEggs.find(g => g.id === id)) addWorldEgg(sp, x, z, id); }
  for (const g of worldEggs.slice()) if (!eggs.has(g.id)) removeEgg(g);
}

// ---------- other explorers ----------
function addRemote(p) {
  if (net.players.has(p.id)) return;
  const pm = makePlayer(new THREE.Color(p.color).getHex());
  buildWeapon(pm, 'club');
  pm.g.visible = false;
  const tag = document.createElement('div');
  tag.className = 'ptag'; tag.textContent = p.name; tag.style.borderColor = p.color;
  $('tags').appendChild(tag);
  net.players.set(p.id, {
    id: p.id, name: p.name, color: p.color, isRemote: true, radius: .45, pm, tag,
    x: 0, y: 0, z: 0, face: 0, nx: 0, ny: 0, nz: 0, nf: 0, fresh: true,
    pl: false, alive: true, weapon: 'club', carry: '', swing: 0, lastSw: 0, phase: 0, pack: [],
  });
}
function removeRemote(id) {
  const p = net.players.get(id); if (!p) return;
  scene.remove(p.pm.g); p.tag.remove();
  p.pack.forEach(d => scene.remove(d.D.root));
  if (typeof clearRemoteStructures === 'function') clearRemoteStructures(id);
  net.players.delete(id);
}
function remoteState(m) {
  const p = net.players.get(m.from); if (!p) return;
  const s = m.p;
  p.nx = s.x; p.ny = s.y; p.nz = s.z; p.nf = s.f;
  if (p.fresh || !p.pl) { p.x = s.x; p.y = s.y; p.z = s.z; p.face = s.f; p.fresh = false; }
  p.pl = !!s.pl; p.alive = s.hp > 0; p.seen = performance.now(); p.vis = !!s.v;
  if (s.sw && !p.lastSw) p.swing = SWING;
  p.lastSw = s.sw;
  if (s.w !== p.weapon) { p.weapon = s.w; buildWeapon(p.pm, s.w); }
  if (typeof setArmor === 'function') setArmor(p.pm, s.ar | 0);
  const carry = (s.c || []).join(',');
  if (carry !== p.carry) { p.carry = carry; p.pm.carry.forEach((egg, i) => { const sp = s.c[i]; egg.visible = !!sp; if (sp) { egg.material.map = eggTex(sp); egg.material.needsUpdate = true; } }); }
  // their base pieces
  if (m.st && typeof syncRemoteStructures === 'function') syncRemoteStructures(m.from, m.st);
  // their dino pack (hatched and tamed)
  const pk = (m.pk || []).filter(([sp]) => specOf(sp));
  while (p.pack.length > pk.length) scene.remove(p.pack.pop().D.root);
  pk.forEach(([sp, stage, x, z, f], i) => {
    let d = p.pack[i];
    if (!d || d.sp !== sp) {
      if (d) scene.remove(d.D.root);
      const D = buildDino(specOf(sp), false); scene.add(D.root);
      d = p.pack[i] = { sp, stage: -1, D, x, z, face: f, nx: x, nz: z, nf: f };
    }
    if (d.stage !== stage) { d.stage = stage; d.D.root.scale.setScalar(SCALE[stage] * (specOf(sp).size || 1)); d.D.head.scale.setScalar(HEADS[stage]); }
    d.nx = x; d.nz = z; d.nf = f;
  });
}
function updateRemotes(dt) {
  const k = Math.min(1, dt * 10);
  const now = performance.now();
  for (const p of net.players.values()) {
    if (p.pl && now - (p.seen || 0) > 3000) p.pl = false; // their tab stopped sending (hidden or frozen)
    const show = p.pl && p.alive;
    p.pm.g.visible = show;
    p.pack.forEach(d => { d.D.root.visible = show; });
    if (!show) { p.tag.hidden = true; continue; }
    const ox = p.x, oz = p.z;
    if (Math.hypot(p.nx - p.x, p.nz - p.z) > 12) { p.x = p.nx; p.z = p.nz; }
    p.x += (p.nx - p.x) * k; p.y += (p.ny - p.y) * k; p.z += (p.nz - p.z) * k;
    p.face += angDiff(p.face, p.nf) * k;
    const spd = Math.hypot(p.x - ox, p.z - oz) / Math.max(dt, 1e-4);
    const pm = p.pm;
    pm.g.position.set(p.x, p.y, p.z); pm.g.rotation.y = p.face;
    const kk = clamp(spd / 6, 0, 1);
    p.phase += dt * spd * 1.9;
    const s = Math.sin(p.phase);
    pm.legL.rotation.x = s * .8 * kk; pm.legR.rotation.x = -s * .8 * kk; pm.armL.rotation.x = -s * .6 * kk;
    if (p.swing > 0) {
      p.swing -= dt; const t = 1 - p.swing / SWING;
      pm.armR.rotation.x = t < .35 ? lerp(-.3, -2.8, t / .35) : lerp(-2.8, -.2, 1 - Math.pow(1 - (t - .35) / .65, 3));
    } else pm.armR.rotation.x = s * .6 * kk - .15;
    pm.hips.position.y = .95 + Math.abs(Math.cos(p.phase)) * .06 * kk;
    // name tag
    tmpV.set(p.x, p.y + 2.75, p.z).project(camera);
    const vis = tmpV.z < 1 && Math.abs(tmpV.x) < 1.1 && Math.abs(tmpV.y) < 1.1 && state === 'play';
    p.tag.hidden = !vis;
    if (vis) p.tag.style.transform = `translate(${(tmpV.x * .5 + .5) * innerWidth}px,${(-tmpV.y * .5 + .5) * innerHeight}px) translate(-50%,-100%)`;
    // pack
    for (const d of p.pack) {
      const dx = d.x, dz = d.z;
      if (Math.hypot(d.nx - d.x, d.nz - d.z) > 12) { d.x = d.nx; d.z = d.nz; }
      d.x += (d.nx - d.x) * k; d.z += (d.nz - d.z) * k; d.face += angDiff(d.face, d.nf) * k;
      const ds = Math.hypot(d.x - dx, d.z - dz) / Math.max(dt, 1e-4);
      d.D.root.position.set(d.x, height(d.x, d.z), d.z); d.D.root.rotation.y = d.face;
      animDino(d.D, dt, ds, 8);
    }
  }
}

// ---------- per-frame network work ----------
function netTick(dt) {
  if (!net.on) return;
  net.sendT -= dt;
  if (net.sendT <= 0) {
    net.sendT = .1;
    const playing = state === 'play' && P.alive;
    netSend({
      t: 'state',
      p: { x: r2(P.x), y: r2(P.y), z: r2(P.z), f: r2(P.face), sw: P.swing > 0 ? 1 : 0, w: P.weapon, c: P.carry, hp: Math.round(P.hp), pl: playing ? 1 : 0, v: document.hidden ? 0 : 1, ar: typeof SV !== 'undefined' ? (SV.tools.marmor ? 2 : SV.tools.armor ? 1 : 0) : 0 },
      pk: playing ? companions.filter(c => c.state === 'ok').slice(0, 8).map(c => [c.sp, c.stage, r2(c.x), r2(c.z), r2(c.face)]) : [],
      st: typeof myStructuresCompact === 'function' ? myStructuresCompact() : [],
    });
  }
  if (isHost() && net.players.size) {
    net.snapT -= dt;
    if (net.snapT <= 0) {
      net.snapT = .1;
      netSend({
        t: 'snap', day, dt: Math.round(dayT * 1e4) / 1e4, story: storySnapshot(),
        e: enemies.filter(e => !e.remote).map(e => [e.id, e.key, r2(e.x), r2(e.z), r2(e.face), Math.round(e.hp), Math.round(e.maxHp), (e.lunge > .2 ? 1 : 0) | (e.night ? 2 : 0) | (e.ko ? 4 : 0) | (e.alpha ? 8 : 0), Math.round(e.torpor || 0), r2(e.tame || 0), e.lvl || 1]),
        g: worldEggs.map(g => [g.id, g.sp, r2(g.x), r2(g.z)]),
      });
    }
  }
}
// Explorers who can currently be attacked (used by the host's dino AI).
function activeRemotes() { return [...net.players.values()].filter(p => p.pl && p.alive); }

// Browsers pause hidden tabs, which would freeze the shared world. A host whose tab is
// hidden hands hosting to another explorer.
function maybeYieldHost() {
  if (!document.hidden || !net.on || !isHost()) return;
  const now = performance.now();
  const next = [...net.players.values()].find(p => p.vis && now - (p.seen || 0) < 3000);
  if (next) netSend({ t: 'yield', next: next.id });
}
document.addEventListener('visibilitychange', maybeYieldHost);
setInterval(maybeYieldHost, 2000);
