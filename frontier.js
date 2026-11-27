'use strict';
// Eggshell Valley · frontier systems (loaded after survival.js).
//
// Adds: metal ore veins and the Forge, storage boxes, supply drops falling from the sky,
// rare Alpha dinos, tame leveling, pack stances (H), baby imprinting and Snooze Tonic (T).
//
// Co-op: ore, drops and boxes are personal like trees and bushes. Alphas are wild dinos, so the
// host owns them; the snap flag 8 marks one. Tonic rides on the hit message (feed:'tonic').

const FR = {ores:[], drops:[], dropT:120, stance:'def', alphaPending:false, box:null, bubbleT:0};
Object.assign(ITEM_LOOK, {ingot:[0xb8c2cc, [.32, .12, .16]], ore:[0x6d6f7a, [.22, .2, .2]], kibble:[0xd8a25a, [.17, .17, .17]]});
Object.assign(HINTS, {
  ko:HINTS.ko + ' A Snooze Tonic (T) keeps them asleep 40 seconds longer.',
  engram:'You have engram points! Open crafting (C) to learn new recipes and building pieces.',
  ore:'Metal ore! Learn the Forge (level 8), then smelt ore into ingots for metal tools, armor and walls.',
  drop:'A supply drop is falling from the sky! Follow its colored beam and open the crate (E).',
  alpha:'Alpha dinos have a red ring. They are very strong and can’t be tamed, but they drop metal and lots of XP.',
  imprint:'Your baby dino wants some attention. Cuddle, feed or walk with it to imprint. Imprinted dinos grow up stronger.',
  stance:'Press H to switch your pack between Defend, Attack everything and Stay peaceful.',
});
const DODE = new THREE.DodecahedronGeometry(1, 0);

// ---------- metal ore veins ----------
const oreRock = toon(0x5d5f69, {flatShading:true}), oreGlint = toon(0xe8c46a, {emissive:0x4a3510, flatShading:true});
function makeOre(o) {
  const g = new THREE.Group();
  part(DODE, oreRock, g, 0, .45, 0, 1, .75, .9);
  part(DODE, oreRock, g, .65, .3, .35, .55, .45, .5);
  part(DODE, oreRock, g, -.5, .25, -.4, .45, .38, .45);
  const glints = [];
  for (let i = 0; i < 6; i++) { const a = i * 1.15; const q = part(OCT, oreGlint, g, Math.cos(a) * .55, .5 + (i % 2) * .32, Math.sin(a) * .5, .13, .24, .13); q.rotation.set(a, a * 2, 0); glints.push(q); }
  g.position.set(o.x, height(o.x, o.z) - .05, o.z); g.rotation.y = o.ry; g.scale.setScalar(o.s);
  g.userData.glints = glints; scene.add(g); o.m = g; refreshOre(o);
}
function refreshOre(o) { o.m.userData.glints.forEach((q, i) => { q.visible = i < Math.ceil(o.amt / o.max * 6); }); o.m.scale.setScalar(o.s * (o.amt > 0 ? 1 : .6)); }
(function placeOres() {
  const rng = mulberry32(WORLD_SEED + 77);
  for (let t = 0; FR.ores.length < 24 && t < 800; t++) {
    const a = rng() * Math.PI * 2, r = 32 + rng() * 102, x = Math.cos(a) * r, z = Math.sin(a) * r, h = height(x, z);
    if (h < 2.5 || h > 22 || blocked(x, z, 2.2) || FR.ores.some(o => Math.hypot(o.x - x, o.z - z) < 14)) continue;
    const o = {x, z, ry:rng() * 6, s:.9 + rng() * .4, amt:4, max:4, regrow:0, r:1.1}; makeOre(o); FR.ores.push(o);
  }
})();
function mineOre(o) {
  if (!SV.tools.pick) { toast('You need a Stone Pick to mine metal ore (C).', 'bad'); SFX.bad(); return; }
  o.amt--; const n = SV.tools.mpick ? 2 : 1;
  P.inv.ore += n; P.inv.stone++; SFX.chop(); P.swing = SWING; P.swingHit = true;
  burst(o.x, height(o.x, o.z) + .8, o.z, 0xe8c46a, 8, 3, .1, .6); popNum(o.x, height(o.x, o.z) + 2, o.z, `+${n} metal ore`, 'heal');
  if (o.amt <= 0) o.regrow = 150;
  refreshOre(o); gainXP(2); hint('ore');
}
function updateOres(dt) {
  for (const o of FR.ores) {
    if (o.amt <= 0) { o.regrow -= dt; if (o.regrow <= 0) { o.amt = o.max; refreshOre(o); } }
    if (!o.seen && Math.hypot(o.x - P.x, o.z - P.z) < 35) o.seen = true;
  }
}
// Explorers bump into ore veins like rocks.
const _frStructCollide = structCollide;
structCollide = function (o, nx, nz) {
  [nx, nz] = _frStructCollide(o, nx, nz);
  for (const v of FR.ores) {
    const dx = nx - v.x, dz = nz - v.z, d = Math.hypot(dx, dz), rr = v.r * v.s + (o.radius || .4);
    if (d < rr && d > 1e-3) { nx = v.x + dx / d * rr; nz = v.z + dz / d * rr; }
  }
  return [nx, nz];
};

// ---------- forge ----------
function updateForges(dt) {
  for (const s of SV.mine) {
    if (s.type !== 'forge') continue;
    s.ore = s.ore || 0; s.fuel = s.fuel || 0; s.ingots = s.ingots || 0;
    const on = s.ore > 0 && s.fuel > 0;
    if (on) { s.ft = (s.ft || 0) + dt; if (s.ft >= 3) { s.ft = 0; s.ore--; s.fuel--; s.ingots++; if (Math.hypot(s.x - P.x, s.z - P.z) < 20) tone(880, .08, 'triangle', .03, 660); } }
    const glow = s.mesh.userData.glow;
    if (glow) glow.material.opacity = on ? .75 + Math.sin(time * 9 + s.x) * .2 : .15;
    if (on && Math.random() < dt * 3) burst(s.x, s.mesh.position.y + 2.1, s.z, 0x777777, 1, 1.2, .14, 1.4);
  }
}
function useForge(s) {
  let msg = [];
  if (s.ingots > 0) { const n = s.ingots; P.inv.ingot += n; s.ingots = 0; msg.push(`Took ${n} metal ingot${n > 1 ? 's' : ''}.`); gainXP(n); SFX.pick(); }
  // Load all your ore, then top up wood: one wood smelts one ingot.
  const ore = P.inv.ore; s.ore += ore; P.inv.ore = 0;
  const wood = Math.min(P.inv.wood, Math.max(0, s.ore - s.fuel)); s.fuel += wood; P.inv.wood -= wood;
  if (ore || wood) { SFX.craft(); msg.push(`Loaded ${[ore && ore + ' ore', wood && wood + ' wood'].filter(Boolean).join(' and ')}.`); }
  if (s.ore > 0) msg.push(s.fuel <= 0 ? 'The forge needs wood to burn.' : s.fuel < s.ore ? `Enough wood for ${s.fuel} of ${s.ore} ingots.` : `Smelting ${s.ore} ore: one ingot every 3 seconds.`);
  else if (!msg.length) msg.push('Bring metal ore and wood to smelt ingots.');
  toast(msg.join(' '), 'good'); SV.saveT = Math.min(SV.saveT, 2);
}
function forgeLabel(s) {
  const parts = [], needWood = s.ore + P.inv.ore > s.fuel && P.inv.wood > 0;
  if (s.ingots > 0) parts.push(`take ${s.ingots} ingot${s.ingots > 1 ? 's' : ''}`);
  if (P.inv.ore > 0) parts.push(`smelt ${P.inv.ore} ore`);
  else if (needWood && s.ore > 0) parts.push('add wood');
  if (parts.length) return 'Forge: ' + parts.join(', ');
  return s.ore > 0 ? `Forge: smelting ${s.ore} ore (${s.fuel} wood left)` : 'Forge: bring metal ore and wood';
}

// ---------- storage box ----------
function openBox(s) {
  togglePanel('boxP'); FR.box = s; s.store = s.store || {}; renderBox();
}
function renderBox() {
  const s = FR.box; if (!s) return;
  const keys = INV_KEYS.filter(k => (P.inv[k] || 0) > 0 || (s.store[k] || 0) > 0);
  $('boxBody').innerHTML = (keys.length ? keys.map(k => `<div class="boxrow"><button data-put="${k}" ${P.inv[k] ? '' : 'disabled'}>${P.inv[k] || 0}</button><span>${LABEL[k] || k}</span><button data-take="${k}" ${s.store[k] ? '' : 'disabled'}>${s.store[k] || 0}</button></div>`).join('')
    : '<p class="charnote">Empty, and your pockets are empty too.</p>') +
    `<div class="boxbtns"><button class="boxbtn" data-all="put">Store all →</button><button class="boxbtn" data-all="take">← Take all</button></div>`;
}
function boxMove(k, put) {
  const s = FR.box; if (!s) return;
  const from = put ? P.inv : s.store, to = put ? s.store : P.inv, n = from[k] || 0; if (!n) return;
  to[k] = (to[k] || 0) + n; from[k] = 0;
}
function boxClick(e) {
  const b = e.target.closest('button'); if (!b || !FR.box) return;
  if (b.dataset.put) boxMove(b.dataset.put, true);
  else if (b.dataset.take) boxMove(b.dataset.take, false);
  else if (b.dataset.all) INV_KEYS.forEach(k => boxMove(k, b.dataset.all === 'put'));
  SFX.pick(); renderBox(); SV.saveT = Math.min(SV.saveT, 2);
}
const _frClosePanels = closePanels;
closePanels = function () { _frClosePanels(); $('boxP').hidden = true; $('invP').hidden = true; FR.box = null; };
// ---------- inventory panel (I) ----------
const ITEMS = {
  wood:['Wood', '#a0703d', 'For tools, building and forge fuel.'],
  stone:['Stone', '#9a968a', 'For tools, walls and campfires.'],
  fiber:['Fiber', '#9cc95a', 'Rope for tools, armor and beds.'],
  flint:['Flint', '#55565e', 'For arrows and spike fences.'],
  hide:['Hide', '#9c6b43', 'For armor, saddles and waterskins.'],
  ore:['Metal ore', '#6d6f7a', 'Smelt it into ingots at a Forge.'],
  ingot:['Metal ingots', '#b8c2cc', 'For metal tools, armor and walls.'],
  berry:['Berries', '#e8304a', 'Click to eat: +11 hunger. Plant-eaters love them.'],
  meat:['Raw meat', '#c4544a', 'Click to eat (it hurts a bit), or cook it at a campfire.'],
  cooked:['Cooked meat', '#8a4a22', 'Click to eat: +38 hunger, +10 health.'],
  kibble:['Dino Kibble', '#d8a25a', 'Tames any dino three times faster.'],
  snooze:['Snooze Pebbles', '#b9a8ff', 'Slingshot ammo that makes dinos sleepy.'],
  arrow:['Flint Arrows', '#c9b48a', 'Bow ammo.'],
  tarrow:['Snooze Arrows', '#9b7cff', 'Bow ammo that knocks dinos out.'],
  tonic:['Snooze Tonic', '#c9b8ff', 'Press T next to a sleeping dino to keep it asleep.'],
};
const ITEM_GROUPS = [['Resources', ['wood', 'stone', 'fiber', 'flint', 'hide', 'ore', 'ingot']], ['Food', ['berry', 'meat', 'cooked', 'kibble']], ['Ammo and tonics', ['snooze', 'arrow', 'tarrow', 'tonic']]];
const FOOD = {berry:[11, 0, 'Ate berries. Hunger +11.'], cooked:[38, 10, 'Ate cooked meat. Hunger +38, health +10.'], meat:[18, -4, 'Raw meat. Filling, but your tummy hurts a bit.']};
function eatItem(k) {
  const f = FOOD[k]; if (!f || !P.alive || !(P.inv[k] > 0)) return;
  if (P.hunger > 97) { toast("You're not hungry right now."); return; }
  P.inv[k]--; P.hunger = Math.min(100, P.hunger + f[0]); P.hp = Math.max(1, Math.min(P.maxHp, P.hp + f[1]));
  SFX.eat(); toast(f[2]);
}
function gearList() {
  const t = SV.tools, g = [];
  if (t.hatchet) g.push(t.mhatchet ? 'Metal Hatchet' : 'Stone Hatchet');
  if (t.pick) g.push(t.mpick ? 'Metal Pick' : 'Stone Pick');
  if (t.spear) g.push(t.pike ? 'Metal Pike' : 'Stone Spear');
  if (t.sling) g.push('Slingshot');
  if (t.bow) g.push('Hunting Bow');
  if (t.armor) g.push(t.marmor ? 'Metal Armor' : 'Hide Armor');
  if (t.saddle) g.push('Riding Saddle');
  if (t.skin) g.push(`Waterskin ${SV.skin}/3`);
  return g;
}
function renderInv() {
  if ($('invP').hidden) return;
  const tile = k => { const [name, col] = ITEMS[k], n = P.inv[k] || 0;
    return `<button class="itile ${n ? '' : 'none'} ${FOOD[k] && n ? 'use' : ''}" data-k="${k}"><i style="background:${col}"></i><span>${name}</span><b>${n}</b></button>`; };
  const gear = gearList(), eggs = P.carry.map(sp => specOf(sp) ? specOf(sp).name : sp);
  const html = ITEM_GROUPS.map(([title, keys]) => `<h4 class="ihead">${title}</h4><div class="igrid">${keys.map(tile).join('')}</div>`).join('') +
    `<h4 class="ihead">Gear</h4><div class="igear">${gear.length ? gear.map(x => `<span>${x}</span>`).join('') : '<em>No tools yet. Craft a Stone Hatchet and Stone Pick (C).</em>'}</div>` +
    `<h4 class="ihead">Eggs <small>${P.carry.length}/3</small></h4><div class="igear">${eggs.length ? eggs.map(x => `<span class="egg">${x} egg</span>`).join('') : '<em>Not carrying any eggs.</em>'}</div>`;
  if ($('invBody').innerHTML !== html) $('invBody').innerHTML = html;
}
function toggleInv() { togglePanel('invP'); $('invInfo').textContent = 'Point at an item to see what it is for. Click food to eat it.'; renderInv(); }


// ---------- supply drops ----------
const DROP_TIERS = [
  {name:'white', col:0xf4f1e8, lvl:0, m:1}, {name:'green', col:0x7dff8a, lvl:6, m:1.6},
  {name:'blue', col:0x6ab8ff, lvl:12, m:2.4}, {name:'purple', col:0xc48cff, lvl:20, m:3.4},
];
const DROP_POOL = [['wood', 10], ['stone', 10], ['fiber', 8], ['hide', 4], ['flint', 5], ['berry', 8], ['cooked', 3], ['arrow', 6], ['snooze', 6], ['kibble', 1], ['tonic', 1], ['ore', 5, 1], ['ingot', 2, 2], ['tarrow', 4, 1]];
const chuteGeo = new THREE.SphereGeometry(1.6, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
function spawnDrop(at) {
  const ti = DROP_TIERS.reduce((a, t, i) => SV.level >= t.lvl ? i : a, 0), tier = DROP_TIERS[ti];
  const s = at || landSpot(28, 65, 1.5, P.x, P.z); if (!s) return null;
  const g = new THREE.Group(), wood = toon(0x9a6a3c, {flatShading:true}), band = toon(tier.col, {emissive:new THREE.Color(tier.col).multiplyScalar(.25).getHex()});
  part(BOX, wood, g, 0, .5, 0, 1.2, 1, 1.2);
  for (const y of [.15, .85]) part(BOX, band, g, 0, y, 0, 1.26, .12, 1.26);
  part(BOX, band, g, 0, .5, .62, .3, .3, .04);
  const chute = new THREE.Group(); g.add(chute);
  part(chuteGeo, toon(tier.col), chute, 0, 3.2, 0, 1, .8, 1);
  for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { const l = part(CYL, toon(0xf3e6c4, {rim:false}), chute, x * .75, 2.1, z * .75, .015, 2.4, .015); l.rotation.set(z * .3, 0, -x * .3); }
  const beam = new THREE.Mesh(BEAM_GEO, new THREE.MeshBasicMaterial({color:tier.col, transparent:true, opacity:.38, depthWrite:false, blending:THREE.AdditiveBlending, fog:false}));
  beam.position.y = 17; g.add(beam);
  const ground = height(s.x, s.z);
  g.position.set(s.x, ground + 55, s.z); scene.add(g);
  const d = {x:s.x, z:s.z, y:ground + 55, ground, ti, m:g, chute, life:300, landed:false};
  FR.drops.push(d);
  toast(`A ${tier.name} supply drop is falling nearby! Follow the beam.`, 'good'); hint('drop');
  tone(660, .25, 'sine', .06, 880); tone(880, .3, 'sine', .05, 990, .25);
  return d;
}
function updateDrops(dt) {
  const playing = state === 'play' && P.alive;
  if (playing) { FR.dropT -= dt; if (FR.dropT <= 0) { FR.dropT = rand(170, 230); if (FR.drops.length < 2) spawnDrop(); } }
  for (let i = FR.drops.length - 1; i >= 0; i--) {
    const d = FR.drops[i];
    if (!d.landed) {
      d.y -= dt * 3.6; d.m.rotation.y += dt * .4; d.chute.rotation.z = Math.sin(time * 1.3 + d.x) * .08;
      if (d.y <= d.ground) { d.y = d.ground; d.landed = true; d.chute.visible = false; burst(d.x, d.ground + .5, d.z, 0xd8c49a, 14, 3, .14, .9); if (Math.hypot(d.x - P.x, d.z - P.z) < 40) noise(.2, .25, 260); }
    } else { d.life -= dt; if (d.life <= 0) { removeDrop(d); continue; } }
    d.m.position.set(d.x, d.y, d.z);
  }
}
function removeDrop(d) { scene.remove(d.m); const i = FR.drops.indexOf(d); if (i >= 0) FR.drops.splice(i, 1); }
function openDrop(d) {
  const tier = DROP_TIERS[d.ti], pool = DROP_POOL.filter(p => (p[2] || 0) <= d.ti), got = [];
  for (let k = 0; k < 4 + d.ti; k++) {
    const [item, base] = pool[Math.floor(Math.random() * pool.length)];
    const n = Math.max(1, Math.round(base * tier.m * rand(.7, 1.2)));
    P.inv[item] = (P.inv[item] || 0) + n; got.push(`${n} ${LABEL[item] || item}`);
  }
  burst(d.x, d.ground + 1, d.z, tier.col, 22, 4, .14, 1.1); SFX.hatch();
  toast('Supply drop: ' + got.join(', ') + '.', 'good');
  if (d.ti >= 2 && Math.random() < .35) { SV.ep += 2; toast('You found an engram note inside: +2 engram points!', 'good'); }
  gainXP(Math.round(15 * tier.m)); removeDrop(d);
}

// ---------- alpha dinos ----------
const ALPHA_KINDS = ['snapjaw', 'thudhorn'];
const alphaRingGeo = new THREE.RingGeometry(.85, 1.2, 32);
const _frCreateEnemy = createEnemy;
createEnemy = function (key, x, z, opt = {}) {
  const alpha = opt.remote ? !!opt.alpha : (ALPHA_KINDS.includes(key) && !opt.noAlpha && Math.random() < (day >= 2 ? .07 : .04));
  const e = _frCreateEnemy(key, x, z, alpha && !opt.remote ? {...opt, lvl:25 + Math.floor(Math.random() * 16)} : opt);
  if (alpha) makeAlpha(e, !opt.remote);
  return e;
};
function makeAlpha(e, local) {
  e.alpha = true;
  e.spec = {...e.spec, name:'Alpha ' + e.spec.name, dmg:e.spec.dmg * 1.8, speed:e.spec.speed * 1.08, meat:e.spec.meat * 2, size:e.spec.size * 1.18};
  e.radius *= 1.18; e.D.root.scale.setScalar(e.spec.size);
  if (local) { e.maxHp = Math.round(e.maxHp * 2.5); e.hp = e.maxHp; }
  const ring = new THREE.Mesh(alphaRingGeo, new THREE.MeshBasicMaterial({color:0xff2a2a, transparent:true, opacity:.6, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending}));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .08; e.D.root.add(ring); e.ring = ring;
  e.bar.fg.material.color.setHex(0xd0202a);
  if (Math.hypot(e.x - P.x, e.z - P.z) < 90 && state === 'play') { toast(`An ${e.spec.name} is prowling nearby. Look for the red ring.`, 'bad'); hint('alpha'); }
}
function updateAlphas(dt) {
  for (const e of enemies) if (e.alpha && e.ring) {
    e.ring.material.opacity = .45 + Math.sin(time * 4 + e.x) * .2; e.ring.rotation.z += dt;
    if (Math.random() < dt * 2.5 && Math.hypot(e.x - P.x, e.z - P.z) < 50) burst(e.x + rand(-.6, .6), e.y + e.D.top * e.spec.size * .5, e.z + rand(-.6, .6), 0xff3a2a, 1, 1.4, .1, .8);
  }
}
const _frKillFx = killFx;
killFx = function (e) {
  _frKillFx(e);
  if (e.alpha) { FR.alphaPending = true; dropItem('ingot', e.x, e.z, 3); dropItem('hide', e.x, e.z, 3); dropItem('kibble', e.x, e.z, 2); burst(e.x, e.y + 1.5, e.z, 0xff3a2a, 26, 5, .16, 1.2); }
};
// ---------- tame leveling ----------
const tameNeed = c => 40 + (c.lvl || 1) * 8;
function rescaleComp(c, full) {
  const base = specOf(c.sp); if (!base) return;
  const lvl = c.lvl || 1, imp = 1 + .3 * (c.imp || 0), ratio = c.maxHp ? c.hp / c.maxHp : 1;
  c.spec = {...base, hp:base.hp * (1 + (lvl - 1) * .04) * imp, dmg:base.dmg * (1 + (lvl - 1) * .03) * imp};
  c.maxHp = c.spec.hp * HPM[c.stage]; c.hp = full ? c.maxHp : Math.max(1, ratio * c.maxHp);
}
function giveTameXP(c, n) {
  c.txp = (c.txp || 0) + n;
  let up = false;
  while (c.txp >= tameNeed(c) && (c.lvl || 1) < 120) { c.txp -= tameNeed(c); c.lvl = (c.lvl || 1) + 1; up = true; }
  if (!up) return;
  rescaleComp(c); c.hp = Math.min(c.maxHp, c.hp + c.maxHp * .3);
  burst(c.x, c.y + 1.2, c.z, 0xffe27a, 12, 3, .1, .9); hearts(c.x, c.y + 1.6, c.z, 2);
  toast(`${c.name} reached level ${c.lvl}! Stronger and tougher.`, 'good');
}
const _frKillRewards = killRewards;
killRewards = function (src) {
  _frKillRewards(src);
  for (const c of companions) if (c.state === 'ok' && !c.home) giveTameXP(c, c === src ? 25 : 8);
  if (FR.alphaPending) { FR.alphaPending = false; gainXP(60); toast('You defeated an Alpha! Big XP, metal and kibble.', 'good'); }
};

// ---------- pack stance ----------
const STANCES = {def:'Defend', agg:'Attack all', pass:'Peaceful'};
function packStance() { return FR.stance; }
function cycleStance() {
  FR.stance = FR.stance === 'def' ? 'agg' : FR.stance === 'agg' ? 'pass' : 'def';
  companions.forEach(c => { if (FR.stance === 'pass') c.target = null; });
  SFX.squeak();
  toast({def:'Pack stance: Defend. They fight hostile dinos near you.', agg:'Pack stance: Attack all. They hunt every wild dino nearby, even peaceful ones.', pass:'Pack stance: Peaceful. They never start or join fights.'}[FR.stance]);
}

// ---------- imprinting ----------
const WANTS = {cuddle:'a cuddle', walk:'a walk with you', berry:'some berries'};
function updateImprint(dt) {
  FR.bubbleT -= dt; const bubble = FR.bubbleT <= 0; if (bubble) FR.bubbleT = 3.5;
  for (const c of companions) {
    if (c.stage >= 2 || c.home || c.state !== 'ok' || (c.imp || 0) >= 1) { c.want = null; continue; }
    if (!c.want) {
      c.wantT = (c.wantT ?? 20) - dt;
      if (c.wantT <= 0) { c.want = ['cuddle', 'walk', 'berry'][Math.floor(Math.random() * 3)]; c.wantLeft = 50; c.walkT = 0; hint('imprint'); }
      continue;
    }
    c.wantLeft -= dt;
    const d = Math.hypot(c.x - P.x, c.z - P.z);
    if (c.want === 'walk' && d < 8 && P.alive && Math.hypot(c.x - (c._wx ?? c.x), c.z - (c._wz ?? c.z)) > .01) c.walkT += dt;
    c._wx = c.x; c._wz = c.z;
    if (c.want === 'walk' && c.walkT >= 12) { imprintDone(c); continue; }
    if (c.wantLeft <= 0) { c.want = null; c.wantT = rand(30, 45); continue; }
    if (bubble && d < 35) popNum(c.x, c.y + 1.4 + c.stage * .4, c.z, c.want === 'walk' ? `♥ walk ${Math.floor(c.walkT / 12 * 100)}%` : c.want === 'cuddle' ? '♥ cuddle?' : '♥ berries?', 'imp');
  }
}
function imprintDone(c) {
  c.imp = Math.min(1, (c.imp || 0) + .2); c.want = null; c.wantT = rand(35, 50);
  rescaleComp(c); c.happy = 2; hearts(c.x, c.y + 1.4, c.z, 5); SFX.squeak();
  toast(`${c.name} is ${Math.round(c.imp * 100)}% imprinted on you!${c.imp >= 1 ? ' It will grow up 30% stronger.' : ''}`, 'good'); gainXP(5);
}

// ---------- snooze tonic ----------
function giveTonic() {
  let best = null, bd = 1e9;
  for (const e of enemies) if (e.ko) { const d = Math.hypot(e.x - P.x, e.z - P.z) - e.radius; if (d < 3 && d < bd) { bd = d; best = e; } }
  if (!best) { toast('Walk up to a sleeping dino to give it Snooze Tonic.'); return; }
  if (P.inv.tonic <= 0) { toast('You have no Snooze Tonic. Craft some (C, level 4).', 'bad'); SFX.bad(); return; }
  P.inv.tonic--; best.D.mouth = 1; SFX.eat();
  popNum(best.x, best.y + best.D.top * best.spec.size * .7, best.z, '+40s Zzz', 'tp');
  if (best.remote) netSend({t:'hit', to:'host', id:best.id, dmg:.01, feed:1, food:'tonic', x:r2(P.x), z:r2(P.z)});
  else feedEnemy(best, 'tonic', P);
}

// ---------- hooks into survival.js ----------
// Trees need a hatchet and rocks need a pick. Stone tools give 2 per hit, metal tools 3.
const hasToolFor = n => n.type === 'tree' ? SV.tools.hatchet : SV.tools.pick;
let toolWarnT = -9;
const _frGather = gather;
gather = function (n) {
  const tree = n.type === 'tree';
  if (!hasToolFor(n)) {
    if (time - toolWarnT > 2.5) { toolWarnT = time; SFX.bad(); toast(tree ? 'You need a Stone Hatchet to chop trees. Craft one (C).' : 'You need a Stone Pick to break rocks. Craft one (C).', 'bad'); }
    return;
  }
  _frGather(n); P.inv[tree ? 'wood' : 'stone'] += (tree ? SV.tools.mhatchet : SV.tools.mpick) ? 2 : 1;
};

// ---------- fallen branches and loose stones (how you get your first tools) ----------
const branchMat = toon(0x8a5a2b), looseMat = toon(0x9a968a, {flatShading:true});
function makeLoose(l) {
  const g = new THREE.Group();
  if (l.type === 'wood') {
    const s = part(CYL, branchMat, g, 0, .14, 0, .1, 1.6, .1); s.rotation.z = Math.PI / 2;
    const t = part(CYL, branchMat, g, .3, .18, .2, .06, .7, .06); t.rotation.set(Math.PI / 2, 0, .8);
    part(SG, toon(0x5f9e48), g, -.75, .2, 0, .2, .14, .2);
  } else {
    part(DODE, looseMat, g, 0, .18, 0, .32, .24, .28); part(DODE, looseMat, g, .34, .1, .18, .18, .13, .18);
  }
  g.rotation.y = rand(0, 6.28); g.position.set(l.x, height(l.x, l.z), l.z); scene.add(g); l.m = g;
}
function placeLoose(type, n, min, max, cx, cz) {
  for (let i = 0; i < n; i++) {
    const s = landSpot(min, max, 1, cx, cz); if (!s) continue;
    const l = {type, x:s.x, z:s.z, home:{min, max, cx, cz}, t:0}; makeLoose(l); FR.loose.push(l);
  }
}
FR.loose = [];
placeLoose('wood', 8, 6, 26, NEST.x, NEST.z); placeLoose('stone', 8, 6, 26, NEST.x, NEST.z);
placeLoose('wood', 40, 26, 130, 0, 0); placeLoose('stone', 40, 26, 130, 0, 0);
function takeLoose(l) {
  const n = l.type === 'wood' ? 1 + (Math.random() < .5 ? 1 : 0) : 1;
  P.inv[l.type] += n; SFX.pick(); popNum(l.x, height(l.x, l.z) + 1, l.z, `+${n} ${l.type}`, 'heal');
  P.swing = SWING * .7; P.swingHit = true;
  l.m.visible = false; l.t = 120;
}
function updateLoose(dt) {
  for (const l of FR.loose) if (l.t > 0) {
    l.t -= dt;
    if (l.t <= 0) { // regrow somewhere nearby, out of sight
      const s = landSpot(l.home.min, l.home.max, 1, l.home.cx, l.home.cz);
      if (s && Math.hypot(s.x - P.x, s.z - P.z) > 25) { l.x = s.x; l.z = s.z; l.m.position.set(l.x, height(l.x, l.z), l.z); }
      l.m.visible = true;
    }
  }
}

// ---------- world map (M) ----------
const MAP_R = 150;
function toggleMap(force) {
  const el = $('mapP'), open = force ?? el.hidden;
  el.hidden = !open; if (open) drawBigMap();
}
function drawBigMap() {
  const cv = $('bigMap'), g = cv.getContext('2d'), W = cv.width, sc = W / (MAP_R * 2);
  const at = (x, z) => [(x + MAP_R) * sc, (z + MAP_R) * sc];
  g.fillStyle = '#36809f'; g.fillRect(0, 0, W, W);
  g.imageSmoothingEnabled = true; g.drawImage(mapBase, (200 - MAP_R) / 2, (200 - MAP_R) / 2, MAP_R, MAP_R, 0, 0, W, W);
  const dot = (x, z, r, fill, stroke, lw = 1.5) => { const [px, pz] = at(x, z); g.beginPath(); g.arc(px, pz, r, 0, 7); g.fillStyle = fill; g.fill(); if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); } };
  const diamond = (x, z, s, fill, stroke) => { const [px, pz] = at(x, z); g.save(); g.translate(px, pz); g.rotate(Math.PI / 4); g.fillStyle = fill; g.fillRect(-s, -s, s * 2, s * 2); g.lineWidth = 2; g.strokeStyle = stroke; g.strokeRect(-s, -s, s * 2, s * 2); g.restore(); };
  for (const o of FR.ores) if (o.seen && o.amt > 0) dot(o.x, o.z, 3, '#e8c46a', '#3a2a10', 1);
  for (const s of SV.all) { const [px, pz] = at(s.x, s.z); g.fillStyle = SV.mine.includes(s) ? '#d8ad5b' : '#c9c2a8'; g.fillRect(px - 2.5, pz - 2.5, 5, 5); }
  for (const e of enemies) if (e.alpha || e.spec.boss) dot(e.x, e.z, 5, '#ff2a2a', '#fff');
  for (const gg of worldEggs) dot(gg.x, gg.z, 4.5, gg.sp === 'star' ? '#ffd84a' : hex(SPECIES[gg.sp].body), '#fff');
  for (const b of landmarks) diamond(b.x, b.z, 6, hex(b.color), story.beacons.includes(b.id) ? '#fff' : '#18201a');
  if (radioStation) dot(radioStation.x, radioStation.z, 6, '#93f7bc', '#fff', 2);
  for (const d of FR.drops) diamond(d.x, d.z, 5, '#' + DROP_TIERS[d.ti].col.toString(16).padStart(6, '0'), '#14100c');
  for (const b of SV.bags) dot(b.x, b.z, 5, '#8a5a33', '#fff', 2);
  for (const c of companions) if (c.state === 'ok') dot(c.x, c.z, 3.5, '#9cff7a', '#163');
  if (net.on) for (const p of activeRemotes()) dot(p.x, p.z, 6, p.color, '#fff', 2);
  { const [nx, nz] = at(NEST.x, NEST.z); g.fillStyle = '#ffc94a'; g.strokeStyle = '#3a2410'; g.lineWidth = 2; g.beginPath(); g.ellipse(nx, nz, 6, 8, 0, 0, 7); g.fill(); g.stroke(); }
  const [px, pz] = at(P.x, P.z); g.save(); g.translate(px, pz); g.rotate(-P.face + Math.PI);
  g.beginPath(); g.moveTo(0, -11); g.lineTo(7.5, 8); g.lineTo(0, 4); g.lineTo(-7.5, 8); g.closePath(); g.fillStyle = '#fff'; g.strokeStyle = '#18201a'; g.lineWidth = 2.5; g.stroke(); g.fill(); g.restore();
}

const _frHatchEgg = hatchEgg;
hatchEgg = function (sp, x, z) {
  _frHatchEgg(sp, x, z);
  const c = companions[companions.length - 1];
  if (c && c.sp === sp && c.stage === 0) { c.imp = 0; c.wantT = 25; rescaleComp(c, true); }
};

const _frFindInteract = findInteract;
findInteract = function () {
  if (SV.riding || SV.build) return null;
  for (const c of companions) {
    if (!c.want || c.want === 'walk' || c.state !== 'ok' || Math.hypot(c.x - P.x, c.z - P.z) > 2.4) continue;
    const pct = Math.round((c.imp || 0) * 100);
    if (c.want === 'cuddle') return {kind:'sv', label:`Cuddle ${c.name} · imprint ${pct}%`, act:() => { c.D.mouth = 1.4; imprintDone(c); }};
    return {kind:'sv', label:P.inv.berry > 0 ? `Feed ${c.name} berries · imprint ${pct}%` : `${c.name} wants berries · you have none`,
      act:() => { if (P.inv.berry <= 0) { toast('Pick some berries first.'); return; } P.inv.berry--; SFX.eat(); imprintDone(c); }};
  }
  for (const d of FR.drops) if (d.landed && Math.hypot(d.x - P.x, d.z - P.z) < 2.6) return {kind:'sv', label:`Open the ${DROP_TIERS[d.ti].name} supply drop`, act:() => openDrop(d)};
  let near = null, nd = 1e9;
  for (const s of SV.mine) {
    const dist = Math.hypot(s.x - P.x, s.z - P.z);
    if (((s.type === 'forge' && dist < 2.7) || (s.type === 'box' && dist < 2.3)) && dist < nd) { nd = dist; near = s; }
  }
  if (near) return near.type === 'forge' ? {kind:'sv', label:forgeLabel(near), act:() => useForge(near)} : {kind:'sv', label:'Open your storage box', act:() => openBox(near)};
  for (const l of FR.loose) if (l.t <= 0 && Math.hypot(l.x - P.x, l.z - P.z) < 1.8) return {kind:'sv', label:l.type === 'wood' ? 'Pick up a fallen branch' : 'Pick up a loose stone', act:() => takeLoose(l)};
  const base = _frFindInteract();
  if (base && base.kind === 'node' && !hasToolFor(base.n)) base.label = base.n.type === 'tree' ? 'Tree · needs a Stone Hatchet (C)' : 'Rock · needs a Stone Pick (C)';
  if (base) return base;
  for (const o of FR.ores) if (o.amt > 0 && Math.hypot(o.x - P.x, o.z - P.z) - o.r * o.s < 1.5) return {kind:'sv', label:SV.tools.pick ? 'Mine metal ore' : 'Metal ore · needs a Stone Pick', act:() => mineOre(o)};
  return null;
};

const _frSvKey = svKey;
svKey = function (code) {
  if (!$('boxP').hidden && (code === 'Escape' || code === 'KeyE')) { closePanels(); return true; }
  if (code === 'KeyM') { toggleMap(); return true; }
  if (code === 'KeyI') { if (SV.build) exitBuild(); toggleInv(); return true; }
  if (code === 'Escape' && !$('invP').hidden) { closePanels(); return true; }
  if (code === 'Escape' && !$('mapP').hidden) { toggleMap(false); return true; }
  if (!SV.build) {
    if (code === 'KeyH') { cycleStance(); return true; }
    if (code === 'KeyT') { giveTonic(); return true; }
  }
  return _frSvKey(code);
};

const _frUpdateHUD = updateHUD;
updateHUD = function () {
  _frUpdateHUD();
  const inv = P.inv, slot = (c, l, v) => `<div class="slot"><i style="background:${c}"></i>${l} <b>${v}</b></div>`;
  let extra = '';
  if (inv.ore) extra += slot('#6d6f7a', 'Ore', inv.ore);
  if (inv.ingot) extra += slot('#b8c2cc', 'Ingots', inv.ingot);
  if (inv.kibble) extra += slot('#d8a25a', 'Kibble', inv.kibble);
  if (inv.tonic) extra += slot('#b9a8ff', 'Tonic', inv.tonic);
  if (extra) $('inv').insertAdjacentHTML('beforeend', extra);
  const hb = $('hotbar');
  if (SV.bowAmmo === 'tarrow' && SV.tools.bow) { const b = hb.children[3] && hb.children[3].querySelector('b'); if (b) { b.textContent = P.inv.tarrow; b.className = 'tq'; } }
  if (companions.length) hb.insertAdjacentHTML('beforeend', `<div class="hslot stance ${FR.stance}"><kbd>H</kbd><span>${STANCES[FR.stance]}</span></div>`);
  document.querySelectorAll('#compList .comp').forEach((el, i) => {
    const c = companions[i]; if (!c) return;
    const st = el.querySelector('.st'); if (!st) return;
    if (c.imp > 0) st.textContent += ` · ♥${Math.round(c.imp * 100)}%`;
    if (c.want && !el.querySelector('.want')) el.insertAdjacentHTML('beforeend', `<span class="want">♥ wants ${WANTS[c.want]}${c.want === 'walk' ? ` · ${Math.floor(c.walkT / 12 * 100)}%` : ''}</span>`);
  });
  if (FR.box) renderBox();
  renderInv();
  // Quick bar: the essentials in one row. Everything else lives in the inventory (I).
  const qb = slot('#a0703d', 'Wood', inv.wood) + slot('#9a968a', 'Stone', inv.stone) + slot('#9cc95a', 'Fiber', inv.fiber) + slot('#e8304a', 'Berries', inv.berry) +
    slot('#ffc94a', 'Eggs', P.carry.length + '/3') + '<div class="slot invkey"><kbd>I</kbd>Inventory</div>';
  if ($('inv').innerHTML !== qb) $('inv').innerHTML = qb;
};

const _frDrawMini = drawMini;
drawMini = function () {
  _frDrawMini();
  const W = mini.width, R = W / 2, sc = R / 70, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  const toS = (x, z, clamp) => { const dx = x - P.x, dz = z - P.z; let sx = (dx * cy - dz * sy) * sc, sz = (dx * sy + dz * cy) * sc; const l = Math.hypot(sx, sz); if (l > R - 6) { if (!clamp) return null; sx *= (R - 7) / l; sz *= (R - 7) / l; } return [R + sx, R + sz]; };
  mctx.save(); mctx.beginPath(); mctx.arc(R, R, R, 0, 7); mctx.clip();
  for (const o of FR.ores) if (o.seen && o.amt > 0) { const p = toS(o.x, o.z); if (p) { mctx.fillStyle = '#e8c46a'; mctx.beginPath(); mctx.arc(p[0], p[1], 2.5, 0, 7); mctx.fill(); } }
  for (const e of enemies) if (e.alpha) { const p = toS(e.x, e.z); if (p) { mctx.beginPath(); mctx.arc(p[0], p[1], 4, 0, 7); mctx.fillStyle = '#ff2a2a'; mctx.fill(); } }
  for (const d of FR.drops) {
    const p = toS(d.x, d.z, true); if (!p) continue;
    mctx.save(); mctx.translate(p[0], p[1]); mctx.rotate(Math.PI / 4);
    mctx.fillStyle = '#' + DROP_TIERS[d.ti].col.toString(16).padStart(6, '0'); mctx.strokeStyle = '#14100c'; mctx.lineWidth = 1.5;
    mctx.fillRect(-4, -4, 8, 8); mctx.strokeRect(-4, -4, 8, 8); mctx.restore();
  }
  mctx.restore();
};

function frUpdate(dt) {
  P.pike = !!SV.tools.pike;
  updateOres(dt); updateForges(dt); updateDrops(dt); updateAlphas(dt); updateImprint(dt); updateLoose(dt);
  if (!$('mapP').hidden) { if (state !== 'play') toggleMap(false); else { FR.mapT = (FR.mapT || 0) - dt; if (FR.mapT <= 0) { FR.mapT = .2; drawBigMap(); } } }
  for (const o of FR.ores) if (o.amt > 0 && Math.hypot(o.x - P.x, o.z - P.z) < 60) o.m.userData.glints.forEach((q, i) => { q.rotation.y += dt * (.5 + i * .1); });
  if (FR.box && (Math.hypot(FR.box.x - P.x, FR.box.z - P.z) > 4 || !SV.mine.includes(FR.box))) closePanels();
  if (state === 'play' && P.alive) {
    if (SV.ep > 0 && SV.level >= 2) hint('engram');
    if (companions.length >= 2) hint('stance');
  }
  FR.alphaPending = false;
}
const _frSvUpdate = svUpdate;
svUpdate = function (dt) { _frSvUpdate(dt); frUpdate(dt); };

// ---------- saving ----------
function frSave() { return {ores:FR.ores.map(o => [o.amt, Math.round(o.regrow), o.seen ? 1 : 0]), stance:FR.stance, dropT:Math.round(FR.dropT)}; }
function frLoad(d) {
  (d.ores || []).forEach(([amt, regrow, seen], i) => { const o = FR.ores[i]; if (!o) return; o.amt = amt; o.regrow = regrow; o.seen = !!seen; refreshOre(o); });
  FR.stance = STANCES[d.stance] ? d.stance : 'def'; FR.dropT = d.dropT || 120;
}
function frReset() {
  FR.ores.forEach(o => { o.amt = o.max; o.regrow = 0; o.seen = false; refreshOre(o); });
  FR.drops.slice().forEach(removeDrop); FR.stance = 'def'; FR.dropT = 120; FR.box = null;
}

(function frInit() {
  $('hud').insertAdjacentHTML('beforeend', '<div id="boxP" class="panel" hidden><h3>Storage box <small>click a number to move it · E to close</small></h3><div class="boxhead"><span>You</span><span></span><span>Box</span></div><div id="boxBody"></div></div>');
  $('boxBody').addEventListener('click', boxClick);
  $('hud').insertAdjacentHTML('beforeend', '<div id="invP" class="panel" hidden><h3>Inventory <small>I to close</small></h3><div id="invBody"></div><p id="invInfo"></p></div>');
  $('invBody').addEventListener('click', e => { const t = e.target.closest('[data-k]'); if (t && FOOD[t.dataset.k]) { eatItem(t.dataset.k); renderInv(); } });
  $('invBody').addEventListener('mouseover', e => { const t = e.target.closest('[data-k]'); if (t) { const [name, , desc] = ITEMS[t.dataset.k]; $('invInfo').innerHTML = `<b>${name}</b> · ${desc}`; } });
  $('hud').insertAdjacentHTML('beforeend', `<div id="mapP" class="panel" hidden><h3>Map <small>M to close</small></h3><canvas id="bigMap" width="560" height="560"></canvas>
    <div class="maplegend"><span><i class="me"></i>You</span><span><i style="background:#ffc94a"></i>Camp nest</span><span><i style="background:#93f7bc"></i>Radio</span><span><i class="dia" style="background:#7cc8ff"></i>Beacons</span>
    <span><i style="background:#d8ad5b;border-radius:2px"></i>Your base</span><span><i style="background:#9cff7a"></i>Your dinos</span><span><i style="background:#ffd84a"></i>Eggs</span><span><i style="background:#e8c46a"></i>Metal ore</span>
    <span><i class="dia" style="background:#c48cff"></i>Supply drops</span><span><i style="background:#ff2a2a"></i>Alphas</span><span><i style="background:#8a5a33"></i>Your bag</span></div></div>`);
  document.querySelector('#title .controls').insertAdjacentHTML('beforeend', '<div><kbd>I</kbd> Inventory</div><div><kbd>H</kbd> Pack stance</div><div><kbd>T</kbd> Snooze Tonic</div>');
})();
