'use strict';
// Eggshell Valley · survival systems.
//
// Loaded after the main game script. Adds: levels and stat points, thirst, new resources
// (fiber, flint, hide), tools, ranged weapons, knock-out-and-feed taming, riding, base
// building, respawning at your bed with a supply bag, and autosave for solo games.
//
// Co-op note: both relays (server.js and the hosted worker) only forward known message
// types, so the features here travel inside the existing ones:
//   state.st          your base pieces (everyone renders and collides with them)
//   hit.tp / hit.feed torpor from a hit, or food given to a sleeping dino (to the host)
//   snap entries      [.., tp, tm] torpor and tame progress; flag 4 = knocked out
//   dead.tamed        the host confirms a finished tame (dino leaves the world)
//   hurt.sid          the host tells a base owner a wild dino damaged one of their pieces

// ---------- creatures ----------
WILD.shellback = {name:'Shellback',form:'anky',body:0x8f7f5e,belly:0xdccca2,accent:0x5d5040,hp:220,dmg:14,speed:4.6,size:1.5,meat:4,aggro:0,neutral:true,reach:2.2};
const TAME_INFO = {
  grazer:{torpor:70,food:'berry',rate:.2,hide:2},
  snapjaw:{torpor:55,food:'meat',rate:.2,hide:1},
  thudhorn:{torpor:170,food:'berry',rate:.1,hide:3},
  shellback:{torpor:150,food:'berry',rate:.12,hide:4},
  grimtooth:{torpor:Infinity,food:'meat',rate:0,hide:8},
};
const TAMED = {
  t_grazer:{name:'Mossback',form:'sauro',body:0x9fb27e,belly:0xdde6c4,accent:0x6f7f52,hp:120,dmg:4,speed:7.6,size:1.3,tamed:true,rideable:true,ability:'Rideable with a saddle. Fast and steady.',blurb:'A gentle giant that trusts you.'},
  t_snapjaw:{name:'Snapjaw',form:'raptor',body:0xa06c3c,belly:0xe0c08c,accent:0x4a2e1c,hp:65,dmg:7,speed:9.6,size:1,tamed:true,ability:'Pack hunter: quick, frequent bites.',blurb:'Fierce, loyal and always hungry.'},
  t_thudhorn:{name:'Thudhorn',form:'trike',body:0x6f7d5b,belly:0xc0c095,accent:0xe8dcc0,hp:170,dmg:11,speed:6.6,size:1.5,tamed:true,rideable:true,ability:'Rideable with a saddle. Hits like a battering ram.',blurb:'A walking wall of horns.'},
  t_shellback:{name:'Shellback',form:'anky',body:0x8f7f5e,belly:0xdccca2,accent:0x5d5040,hp:200,dmg:6,speed:5.2,size:1.3,tamed:true,armor:true,ability:'Armored: takes half damage.',blurb:'Slow, sturdy and unbothered.'},
};
const specOf = sp => SPECIES[sp] || TAMED[sp];
Object.assign(LABEL, {fiber:'fiber', hide:'hide', flint:'flint', snooze:'snooze pebbles', arrow:'arrows', tarrow:'snooze arrows', ore:'metal ore', ingot:'metal ingots', tonic:'snooze tonic', kibble:'kibble'});
GOALS.push({id:'tame',text:'Tame a wild dino (knock it out, then feed it)'},{id:'ride',text:'Ride a tamed Mossback or Thudhorn'},{id:'base',text:'Build a base with 6 walls or gates'},{id:'lvl10',text:'Reach level 10'});

// ---------- state ----------
const SV = {level:1,xp:0,points:0,stats:{hp:0,stam:0,melee:0,speed:0},tools:{},water:100,skin:0,bed:null,
  mine:[],remote:new Map(),remoteKey:new Map(),all:[],build:null,riding:null,shots:[],bags:[],sid:0,
  saveT:20,spawnT:6,attackWarnT:0,loadNext:null,hints:new Set(),relock:false,eggs:[],breedLvl:{},raidT:30,ep:0,known:new Set(),bowAmmo:'arrow'};
const xpNeed = L => 25 + (L - 1) * 20;
const INV_KEYS = ['wood','stone','berry','meat','cooked','fiber','hide','flint','snooze','arrow','tarrow','ore','ingot','tonic','kibble'];
// Engram points: spend them to learn recipes and building pieces (C). Level 1 basics are known from the start.
const epFor = L => 3 + Math.floor(L / 4);
const epCost = x => x.with ? 0 : Math.ceil(x.lvl / 2) + 1;
const svKnows = x => x.lvl <= 1 || SV.known.has(x.id);
function ensureInv() { for (const k of INV_KEYS) P.inv[k] = P.inv[k] || 0; }
function applyStats() {
  const s = SV.stats;
  P.maxHp = 100 + 10 * s.hp; P.maxStam = 100 + 10 * s.stam;
  P.meleeMul = 1 + .08 * s.melee; P.spdMul = 1 + .03 * s.speed;
  P.hp = Math.min(P.maxHp, P.hp); P.stam = Math.min(P.maxStam, P.stam);
}
function gainXP(n) {
  if (!n) return;
  const was = SV.level;
  SV.xp += n;
  while (SV.xp >= xpNeed(SV.level)) { SV.xp -= xpNeed(SV.level); SV.level++; SV.points++; SV.ep += epFor(SV.level); }
  if (SV.level === was) return;
  P.hp = P.maxHp; P.stam = P.maxStam; SFX.grow();
  burst(P.x, P.y + 1.5, P.z, 0xffe27a, 18, 4, .12, 1);
  toast(`Level ${SV.level}! ${SV.points} stat point${SV.points > 1 ? 's' : ''} (K) and ${SV.ep} engram point${SV.ep > 1 ? 's' : ''} to learn new things (C).`, 'good');
  // Tell the player what they can learn now, and where.
  const fresh = engramList().filter(x => x.lvl > was && x.lvl <= SV.level).map(x => x.name);
  if (fresh.length) toast('New engrams: ' + fresh.join(', ') + '. Learn them in crafting (C).', 'good');
  if (SV.level >= 10) goal('lvl10');
  SV.saveT = Math.min(SV.saveT, 1);
}
// One-time tips, shown the first time each situation comes up.
const HINTS = {
  start:'You need tools! Pick up fallen branches and loose stones (E), get fiber from bushes, then craft a Stone Hatchet and Stone Pick (C).',
  water:'You’re getting thirsty. Drink at any shoreline (E), or craft a Waterskin.',
  hide:'You got hide! It makes armor, a waterskin, a slingshot and a riding saddle (C).',
  flint:'You found flint. It makes arrows and spike fences.',
  sling:'To tame a dino: hit it with Snooze Pebbles until it falls asleep, then feed it (E) before it wakes.',
  ko:'Sleeping dinos wake up after a while. Feed them quickly; cooked meat tames meat-eaters faster.',
  night:'Night is coming. Walls and a campfire keep you safe (V to build). Wild dinos will try to break in.',
  tamed:'Tamed dinos fight beside you. Mossbacks and Thudhorns can be ridden once you craft a Riding Saddle.',
  build:'Build mode: 1–8 picks a piece, Q rotates, click places it. Beds make you wake up right here.',
  breed:'Two adults of the same kind are getting cozy. Keep them close together and they will lay an egg.',
  garden:'Your Berry Garden grows a berry every 25 seconds. Harvest it with E.',
  raid:'Raiders are heading for your base! Walls, gates and spike fences slow them down.',
};
function hint(id) {
  if (SV.hints.has(id)) return;
  SV.hints.add(id); toast(HINTS[id]);
}
const costText = c => Object.entries(c).map(([k, v]) => `${v} ${LABEL[k] || k}`).join(', ');
const svAfford = c => Object.entries(c).every(([k, v]) => (P.inv[k] || 0) >= v);
function svPay(c) { for (const [k, v] of Object.entries(c)) P.inv[k] -= v; }

// ---------- crafting ----------
const SV_RECIPES = [
  {name:'Stone Spear',lvl:1,cost:{wood:5,stone:3},desc:'Melee: twice the damage, longer reach. Hotbar 2.',have:()=>SV.tools.spear,make(){SV.tools.spear=true;equipWeapon('spear');goal('spear');}},
  {name:'Stone Pick',lvl:1,cost:{wood:3,stone:3,fiber:3},desc:'Needed to break rocks for stone and flint, and to mine metal ore.',have:()=>SV.tools.pick,make(){SV.tools.pick=true;}},
  {name:'Stone Hatchet',lvl:1,cost:{wood:3,stone:3,fiber:3},desc:'Needed to chop trees for wood.',have:()=>SV.tools.hatchet,make(){SV.tools.hatchet=true;}},
  {name:'Herbal Wrap',lvl:1,cost:{berry:4,fiber:2},desc:'Heals 45 health right away.',make(){P.hp=Math.min(P.maxHp,P.hp+45);popNum(P.x,P.y+2.4,P.z,'+45','heal');}},
  {name:'Waterskin',lvl:2,cost:{hide:3,fiber:4},desc:'Holds 3 drinks. Fills up when you drink at water. Q to drink.',have:()=>SV.tools.skin,make(){SV.tools.skin=true;SV.skin=3;}},
  {name:'Warm Stones',lvl:2,cost:{stone:6,wood:3},desc:'Eggs in the nest hatch twice as fast.',have:()=>warmStones,make(){warmStones=true;warmMesh.visible=true;}},
  {name:'Dino Treats',lvl:2,cost:{berry:3,cooked:1},desc:'Hatched dinos in your pack get a big growth boost.',make(){companions.forEach(c=>{c.xp+=80;if(c.state==='ok')hearts(c.x,c.y+2,c.z,2);});}},
  {name:'Slingshot',lvl:3,cost:{wood:4,fiber:6,hide:2},desc:'Fires Snooze Pebbles that knock dinos out for taming. Hotbar 3.',have:()=>SV.tools.sling,make(){SV.tools.sling=true;equipWeapon('sling');}},
  {name:'Snooze Pebbles ×5',lvl:3,cost:{stone:3,berry:4},desc:'Slingshot ammo. Every hit makes a dino sleepier.',make(){P.inv.snooze+=5;}},
  {name:'Hide Armor',lvl:4,cost:{hide:6,fiber:6},desc:'You take 25% less damage.',have:()=>SV.tools.armor,make(){SV.tools.armor=true;}},
  {name:'Riding Saddle',lvl:5,cost:{hide:8,fiber:8,wood:2},desc:'Ride tamed Mossbacks and Thudhorns. Press R next to one.',have:()=>SV.tools.saddle,make(){SV.tools.saddle=true;}},
  {name:'Hunting Bow',lvl:6,cost:{wood:6,fiber:10,hide:3},desc:'Strong ranged weapon that uses arrows. Hotbar 4.',have:()=>SV.tools.bow,make(){SV.tools.bow=true;equipWeapon('bow');}},
  {name:'Flint Arrows ×5',lvl:6,cost:{wood:2,flint:2,fiber:2},desc:'Ammo for the Hunting Bow.',with:'Hunting Bow',make(){P.inv.arrow+=5;}},
  {name:'Snooze Tonic',lvl:4,cost:{berry:6,fiber:2,stone:1},desc:'Give it to a sleeping dino (T) to keep it asleep 40 seconds longer.',make(){P.inv.tonic++;}},
  {name:'Dino Kibble ×2',lvl:5,cost:{cooked:1,berry:4,fiber:3},desc:'The best taming food. Any dino tames three times faster on it.',make(){P.inv.kibble+=2;}},
  {name:'Snooze Arrows ×5',lvl:7,cost:{flint:2,fiber:3,berry:4},desc:'Bow ammo that knocks dinos out fast. Press 4 again to switch arrows.',make(){P.inv.tarrow+=5;}},
  {name:'Healing Brew',lvl:8,cost:{berry:8,fiber:3,flint:1},desc:'Heals 90 health right away.',make(){P.hp=Math.min(P.maxHp,P.hp+90);popNum(P.x,P.y+2.4,P.z,'+90','heal');}},
  {name:'Metal Pick',lvl:10,cost:{ingot:2,wood:2,hide:2},desc:'Rocks give triple stone. Ore veins give extra ore.',have:()=>SV.tools.mpick,make(){SV.tools.mpick=SV.tools.pick=true;}},
  {name:'Metal Hatchet',lvl:10,cost:{ingot:2,wood:2,hide:2},desc:'Trees give triple wood.',have:()=>SV.tools.mhatchet,make(){SV.tools.mhatchet=SV.tools.hatchet=true;}},
  {name:'Metal Pike',lvl:12,cost:{ingot:4,wood:3,hide:2},desc:'Upgrades your spear: 70% more damage. Hotbar 2.',have:()=>SV.tools.pike,make(){SV.tools.pike=SV.tools.spear=true;equipWeapon('spear');}},
  {name:'Metal Armor',lvl:14,cost:{ingot:10,hide:6,fiber:4},desc:'You take 45% less damage.',have:()=>SV.tools.marmor,make(){SV.tools.marmor=SV.tools.armor=true;}},
];
SV_RECIPES.forEach(r => { r.id = r.name; });
SV_RECIPES.find(r => r.name === 'Snooze Pebbles ×5').with = 'Slingshot';
const RKEYS = ['1','2','3','4','5','6','7','8','9','0','-','='];
const knownRecipes = () => SV_RECIPES.filter(svKnows);
// Everything you can learn: recipes, then building pieces.
function engramList() {
  return [...SV_RECIPES.filter(r => !r.with), ...PIECE_KEYS.map(k => PIECES[k])].filter(x => x.lvl > 1);
}
function learnEngram(id) {
  const x = engramList().find(q => q.id === id); if (!x || svKnows(x)) return;
  if (SV.level < x.lvl) { toast(`${x.name} can be learned at level ${x.lvl}.`, 'bad'); SFX.bad(); return; }
  const c = epCost(x);
  if (SV.ep < c) { toast(`${x.name} needs ${c} engram points. You have ${SV.ep}. Level up to earn more.`, 'bad'); SFX.bad(); return; }
  SV.ep -= c; SV.known.add(x.id);
  SV_RECIPES.filter(r => r.with === x.name).forEach(r => SV.known.add(r.id));
  SFX.grow(); toast(`Learned ${x.name}!${x.size ? ' Build it with V.' : ''}`, 'good');
  renderCraft(); renderBuild(); SV.saveT = Math.min(SV.saveT, 2);
}
renderCraft = function () {
  const known = knownRecipes(), learn = engramList().filter(x => !svKnows(x)).sort((a, b) => a.lvl - b.lvl);
  $('recList').innerHTML = known.map((r, i) => {
    const have = r.have && r.have(), ok = svAfford(r.cost), cls = have ? 'made' : ok ? '' : 'no';
    return `<button class="rec ${cls}" data-i="${SV_RECIPES.indexOf(r)}"><kbd>${RKEYS[i] || '·'}</kbd><strong>${r.name}${have ? ' · made' : ''}</strong><span><span class="cost">${costText(r.cost)}</span> · ${r.desc}</span></button>`;
  }).join('') + (learn.length ? `<h4 class="engh">Engrams to learn <b>${SV.ep} point${SV.ep === 1 ? '' : 's'}</b></h4>` + learn.map(x => {
    const c = epCost(x), cls = SV.level < x.lvl ? 'lock' : SV.ep < c ? 'no' : 'can';
    return `<button class="rec eng ${cls}" data-learn="${x.id}"><kbd>${c}</kbd><strong>${x.name}${x.size ? ' · building' : ''}${SV.level < x.lvl ? ` · level ${x.lvl}` : ''}</strong><span>${x.desc}</span></button>`;
  }).join('') : '');
};
craft = function (i) {
  const r = SV_RECIPES[i]; if (!r) return;
  if (r.have && r.have()) { toast(`You already have ${r.name}.`); return; }
  if (!svKnows(r)) { toast(`Learn ${r.name} first (engram, level ${r.lvl}).`, 'bad'); SFX.bad(); return; }
  if (!svAfford(r.cost)) { toast(`${r.name} needs ${costText(r.cost)}.`, 'bad'); SFX.bad(); return; }
  if (r.name === 'Dino Treats' && !companions.length) { toast('Hatch a dino first. Treats need someone to eat them.'); return; }
  svPay(r.cost); r.make(); SFX.craft(); toast(`Crafted ${r.name}.`, 'good'); gainXP(4); renderCraft();
};
function craftKnown(n) { const r = knownRecipes()[n]; if (r) craft(SV_RECIPES.indexOf(r)); }

// ---------- weapons and hotbar ----------
const HOTBAR = [['club','Club',()=>true],['spear','Spear',()=>SV.tools.spear],['sling','Slingshot',()=>SV.tools.sling],['bow','Bow',()=>SV.tools.bow]];
function equipWeapon(w) {
  const slot = HOTBAR.find(h => h[0] === w);
  if (!slot || !slot[2]()) return false;
  P.weapon = w; buildWeapon(); return true;
}
function equipSlot(i) {
  const slot = HOTBAR[i]; if (!slot) return;
  if (!slot[2]()) { toast(`Craft the ${slot[1].toLowerCase()} first (C).`); return; }
  if (SV.riding) { toast('Get off your dino to switch weapons.'); return; }
  if (slot[0] === 'bow' && P.weapon === 'bow') {
    if (!SV.known.has('Snooze Arrows ×5')) { toast('Learn Snooze Arrows (level 7) to load knock-out arrows.'); return; }
    SV.bowAmmo = SV.bowAmmo === 'arrow' ? 'tarrow' : 'arrow'; SFX.pick();
    toast(SV.bowAmmo === 'tarrow' ? 'Loaded Snooze Arrows: they knock dinos out.' : 'Loaded Flint Arrows.'); return;
  }
  equipWeapon(slot[0]); SFX.pick();
}
const _svBuildWeapon = buildWeapon;
buildWeapon = function (pm = PM, weapon = P.weapon) {
  if (weapon !== 'sling' && weapon !== 'bow') return _svBuildWeapon(pm, weapon);
  while (pm.hold.children.length) pm.hold.remove(pm.hold.children[0]);
  const wood = toon(0x8a5a2b), band = toon(0x5a3420), str = toon(0xf3e6c4, {rim:false});
  if (weapon === 'sling') {
    part(CYL, wood, pm.hold, 0, .15, 0, .045, .35, .045);
    for (const s of [-1, 1]) { const f = part(CYL, wood, pm.hold, s * .08, .42, 0, .035, .26, .035); f.rotation.z = -s * .35; }
    part(BOX, band, pm.hold, 0, .54, 0, .2, .03, .03);
  } else {
    const bow = part(new THREE.TorusGeometry(.6, .03, 6, 20, Math.PI * .9), wood, pm.hold, 0, .25, 0, 1);
    bow.rotation.set(0, Math.PI / 2, Math.PI / 2 + Math.PI * .05);
    part(CYL, str, pm.hold, 0, .25, -.02, .008, 1.15, .008);
  }
};
const PEBBLE = new THREE.DodecahedronGeometry(.1, 0), pebbleMat = toon(0xb9a8ff, {emissive:0x2a1a66});
function arrowMesh(tranq) {
  const g = new THREE.Group();
  part(CYL, toon(0x9a6a3c), g, 0, 0, 0, .025, .9, .025).rotation.x = Math.PI / 2;
  part(CONE, tranq ? pebbleMat : toon(0x6f6f78, {flatShading:true}), g, 0, 0, .5, .05, .14, .05).rotation.x = Math.PI / 2;
  for (const s of [-1, 1]) part(BOX, toon(tranq ? 0x9b7cff : 0xe0533d), g, s * .03, 0, -.4, .04, .01, .12);
  return g;
}
function fireRanged() {
  if (!P.alive || P.atkCd > 0) return;
  const w = P.weapon, ammo = w === 'sling' ? 'snooze' : SV.bowAmmo;
  if ((P.inv[ammo] || 0) <= 0) { toast(w === 'sling' ? 'No Snooze Pebbles. Craft some (C).' : ammo === 'tarrow' ? 'No Snooze Arrows. Craft some, or press 4 for flint arrows.' : 'No arrows. Craft Flint Arrows (C).', 'bad'); SFX.bad(); P.atkCd = .4; return; }
  P.inv[ammo]--; P.atkCd = w === 'sling' ? .55 : .8;
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  const from = new THREE.Vector3(P.x, P.y + 1.5, P.z), speed = w === 'sling' ? 34 : 48, grav = w === 'sling' ? 9 : 5;
  // Aim assist: a dino within a few degrees of the crosshair gets aimed at directly.
  let aim = camera.position.clone().addScaledVector(dir, 60), best = .14;
  for (const e of enemies) {
    const c = new THREE.Vector3(e.x, e.y + e.D.top * e.spec.size * .45, e.z), to = c.clone().sub(camera.position), d = to.length();
    if (d > 55 || c.distanceTo(from) < 1) continue;
    const ang = to.normalize().angleTo(dir) - Math.min(.08, e.radius / d);
    if (ang < best) { best = ang; aim = c; }
  }
  const flight = aim.distanceTo(from) / speed;
  aim.y += .5 * grav * flight * flight; // lift the shot so it lands where you aimed
  const v = aim.sub(from).normalize().multiplyScalar(speed);
  P.face = Math.atan2(v.x, v.z); P.swing = SWING * .6; P.swingHit = true;
  const tranq = ammo === 'tarrow', m = w === 'sling' ? new THREE.Mesh(PEBBLE, pebbleMat) : arrowMesh(tranq);
  m.position.copy(from); scene.add(m);
  SV.shots.push({m, v, w, life:2.5, dmg:w === 'sling' ? 4 : tranq ? 6 : 22, tp:w === 'sling' ? 30 : tranq ? 60 : 0});
  SFX.swing();
}
function updateRangedShots(dt) {
  for (let i = SV.shots.length - 1; i >= 0; i--) {
    const s = SV.shots[i], p = s.m.position;
    s.life -= dt; s.v.y -= (s.w === 'sling' ? 9 : 5) * dt;
    p.addScaledVector(s.v, dt);
    if (s.w === 'bow') s.m.lookAt(p.x + s.v.x, p.y + s.v.y, p.z + s.v.z); else s.m.rotation.x += dt * 12;
    let done = s.life <= 0 || p.y < height(p.x, p.z);
    if (!done) for (const e of enemies) {
      const h = e.D.top * e.spec.size, cy = e.y + h * .45;
      if (Math.hypot(p.x - e.x, p.z - e.z) < e.radius + .6 && Math.abs(p.y - cy) < h * .55 + .4) {
        hitEnemy(e, Math.round(s.dmg * (P.meleeMul || 1)), P, false, s.tp);
        burst(p.x, p.y, p.z, s.w === 'sling' ? 0xb9a8ff : 0xfff4dc, 6, 3, .08, .5); SFX.hit(); done = true; break;
      }
    }
    if (done) { scene.remove(s.m); SV.shots.splice(i, 1); }
  }
}
const _svAttack = attack;
attack = function () {
  if (SV.build) { placePiece(); return; }
  if (SV.riding) { mountAttack(); return; }
  if (P.weapon === 'sling' || P.weapon === 'bow') { fireRanged(); return; }
  _svAttack();
};

// ---------- taming ----------
function applyTorpor(e, tp) {
  const info = TAME_INFO[e.key];
  if (!info || !isFinite(info.torpor) || e.ko || e.alpha) return;
  e.torpor = (e.torpor || 0) + tp;
  popNum(e.x, e.y + e.D.top * e.spec.size + .4, e.z, '+' + tp + ' zz', 'tp');
  if (e.torpor >= info.torpor) {
    e.ko = true; e.koT = 45; e.tame = 0; e.target = null; e.fleeT = 0; e.charge = 0;
    if (Math.hypot(e.x - P.x, e.z - P.z) < 40) { tone(150, .6, 'triangle', .07, 95); tone(120, .7, 'triangle', .05, 80, .5); setTimeout(() => hint('ko'), 2500); }
    if (Math.hypot(e.x - P.x, e.z - P.z) < 60) toast(`The ${e.spec.name} fell asleep! Feed it ${info.food === 'meat' ? 'meat' : 'berries'} (E) to tame it.`, 'good');
  }
}
const foodRate = (info, food) => info.rate * (food === 'kibble' ? 3 : food === 'cooked' ? 1.7 : 1);
function foodFor(e) {
  const info = TAME_INFO[e.key];
  if (P.inv.kibble > 0) return 'kibble';
  if (info.food === 'meat') return P.inv.cooked > 0 ? 'cooked' : P.inv.meat > 0 ? 'meat' : null;
  return P.inv.berry > 0 ? 'berry' : null;
}
function svFeed(e) {
  const info = TAME_INFO[e.key], food = foodFor(e);
  if (!food) { toast(`This ${e.spec.name} only eats ${info.food === 'meat' ? 'meat' : 'berries'}, and you have none.`, 'bad'); return; }
  P.inv[food]--; e.D.mouth = 1; hearts(e.x, e.y + e.D.top * e.spec.size * .6, e.z, 1); SFX.eat();
  if (e.remote) {
    netSend({t:'hit', to:'host', id:e.id, dmg:.01, feed:1, food, x:r2(P.x), z:r2(P.z)});
    e.tame = Math.min(.99, (e.tame || 0) + foodRate(info, food));
  } else feedEnemy(e, food, P);
}
function feedEnemy(e, food, feeder) {
  if (!e.ko) return;
  if (food === 'tonic') { e.koT = Math.min(90, e.koT + 40); return; }
  const info = TAME_INFO[e.key];
  e.tame = (e.tame || 0) + foodRate(info, food);
  e.koT = Math.min(60, e.koT + 10);
  if (e.tame >= 1) completeTame(e, feeder);
}
// Wild dinos have levels (tougher as the days pass). Tames keep their level plus a 25% taming bonus.
function rollLevel() { return Math.min(40, 1 + Math.floor(Math.pow(Math.random(), 1.5) * 20) + Math.floor((day - 1) * 1.5)); }
const _svCreateEnemy = createEnemy;
createEnemy = function (key, x, z, opt = {}) {
  const e = _svCreateEnemy(key, x, z, opt);
  e.lvl = opt.lvl || (WILD[key].boss ? 30 : rollLevel());
  if (!opt.remote) { e.maxHp = Math.round(e.maxHp * (1 + (e.lvl - 1) * .035)); e.hp = e.maxHp; }
  return e;
};
function completeTame(e, feeder) {
  const {key, x, z} = e, lvl = (e.lvl || 1) + Math.floor((e.lvl || 1) * .25);
  burst(x, e.y + 1, z, 0xffe27a, 16, 4, .12, 1); hearts(x, e.y + 2, z, 4);
  removeEnemy(e);
  if (net.on) netSend({t:'dead', id:e.id, x:r2(x), z:r2(z), meat:0, tamed:1, key, lvl, by:feeder === P ? net.id : feeder.id});
  if (feeder === P) finishTame(key, x, z, lvl);
}
function finishTame(key, x, z, lvl) {
  const c = spawnCompanion('t_' + key, x, z, {stage:2, lvl:Math.max(1, Math.min(60, +lvl || 1))});
  const k = document.querySelector('#hatch .k');
  if (k) { k.textContent = 'You tamed a wild dino!'; setTimeout(() => { k.textContent = 'A new friend hatched!'; }, 4500); }
  hatchBanner(c.name, c.spec); SFX.hatch(); gainXP(40); goal('tame');
  toast(c.spec.rideable && !SV.tools.saddle ? `${c.name} joined your pack! Craft a Riding Saddle (level 5) to ride it.` : `${c.name} joined your pack!`, 'good');
  SV.saveT = Math.min(SV.saveT, 1);
}
function spawnCompanion(sp, x, z, o = {}) {
  // Each companion gets its own copy of its species stats, scaled by its level.
  const lvl = o.lvl || 1, base = specOf(sp);
  const spec = {...base, hp:base.hp * (1 + (lvl - 1) * .04), dmg:base.dmg * (1 + (lvl - 1) * .03)};
  const stage = o.stage ?? 0, D = buildDino(spec, false), sc = SCALE[stage] * (spec.size || 1);
  D.head.scale.setScalar(HEADS[stage]); D.root.scale.setScalar(sc); scene.add(D.root);
  const following = companions.filter(c => !c.home).length;
  const c = {sp, spec, D, name:o.name || pickName(), x, z, y:height(x, z), stage, xp:o.xp ?? STAGE_XP[stage], maxHp:spec.hp * HPM[stage], hp:spec.hp * HPM[stage],
    mode:o.mode || 'follow', home:following >= 6, state:'ok', restT:0, target:null, cd:0, face:rand(0, 6), kx:0, kz:0, flash:0, curSpd:0, happy:1,
    radius:(.35 + stage * .15) * Math.max(1, (spec.size || 1) * .8), guard:{x, z}, healT:0, isComp:true, scaleNow:sc, bar:makeBar(0x93d66b), barT:0, abilT:rand(5, 15), tamed:!!spec.tamed, lvl, mateCd:60};
  companions.push(c);
  return c;
}
function koPose(e, dt) {
  const ko = !!e.ko;
  e._ko = lerp(e._ko || 0, ko ? 1 : 0, Math.min(1, dt * 4));
  e.D.rig.rotation.z = e._ko * 1.3; e.D.rig.position.y = -e._ko * .25;
  if (ko) {
    e.D.eyes.forEach(x => x.scale.y = .1);
    const d = Math.hypot(e.x - P.x, e.z - P.z);
    e._zz = (e._zz || 0) - dt;
    if (e._zz <= 0 && d < 40) { e._zz = 1.5; popNum(e.x, e.y + e.D.top * e.spec.size * .6, e.z, 'Zzz', 'tp'); }
    e.bar.g.visible = d < 40;
    e.bar.fg.material.color.setHex(0xb58cff);
    e.bar.fg.scale.x = Math.max(.001, e.tame || 0);
    e.bar.g.position.set(e.x, e.y + e.D.top * e.spec.size * .7 + .6, e.z); e.bar.g.quaternion.copy(camera.quaternion);
  } else if (e._wasKo) e.bar.fg.material.color.setHex(e.spec.boss ? 0xff5a4a : 0xff7466);
  e._wasKo = ko;
}
const _svUpdateEnemy = updateEnemy;
updateEnemy = function (e, dt) {
  if (!e.remote && e.ko) {
    e.koT -= dt; e.kx = e.kz = 0; e.curSpd = 0;
    if (e.koT <= 0) {
      e.ko = false; e.torpor = 0; e.tame = 0;
      if (Math.hypot(e.x - P.x, e.z - P.z) < 40) toast(`The ${e.spec.name} woke up before it was tamed!`, 'bad');
    }
    enemyVisuals(e, dt); koPose(e, dt); return;
  }
  if (!e.remote) { if (e.torpor > 0) e.torpor = Math.max(0, e.torpor - 4 * dt); if (e.angry > 0) e.angry -= dt; }
  e._blockedBy = null;
  // Raiders march on the base, only turning on explorers or dinos that come close.
  if (e.raid && !e.remote && !e.leaving) { const t = e.target; if (!t || (t !== e.raid && Math.hypot(t.x - e.x, t.z - e.z) > 18)) e.target = e.raid; }
  _svUpdateEnemy(e, dt);
  if (!enemies.includes(e)) return;
  koPose(e, dt);
  // Wild dinos that bump into a base while hunting start breaking it down.
  if (!e.remote && e.target && e._blockedBy && e.cd <= 0 && !e.spec.passive) {
    e.cd = 1.3; e.lunge = .3; e.D.mouth = 1;
    damageStructureAny(e._blockedBy, e.spec.dmg * 1.5 * (e.charge > 0 ? 3 : 1), e);
  }
};

// ---------- riding ----------
function nearestRideable(range) {
  let best = null, bd = range;
  for (const c of companions) { if (c.state !== 'ok' || !c.spec.rideable) continue; const d = Math.hypot(c.x - P.x, c.z - P.z); if (d < bd) { bd = d; best = c; } }
  return best;
}
function toggleRide() {
  if (SV.riding) { dismount(); return; }
  const c = nearestRideable(3.5);
  if (!c) { toast(companions.some(c => c.spec.rideable) ? 'Walk up to your Mossback or Thudhorn to ride it.' : 'Tame a Mossback or Thudhorn to ride: knock it out with Snooze Pebbles, then feed it berries.'); return; }
  if (!SV.tools.saddle) { toast('You need a Riding Saddle first (level 5, press C).', 'bad'); return; }
  if (SV.build) exitBuild();
  SV.riding = c; c.ridden = true; c.target = null;
  goal('ride'); SFX.squeak(); toast(`Riding ${c.name}. Click to attack, R to get off.`, 'good');
}
function dismount(silent) {
  const c = SV.riding; SV.riding = null;
  if (c) { c.ridden = false; P.x = c.x + Math.cos(c.face) * (c.radius + 1.2); P.z = c.z - Math.sin(c.face) * (c.radius + 1.2); }
  P.y = height(P.x, P.z); P.vy = 0;
  PM.legL.rotation.z = 0; PM.legR.rotation.z = 0; PM.g.position.set(P.x, P.y, P.z);
  if (!silent) toast('You hop off.');
}
function mountAttack() {
  const c = SV.riding; if (!c || P.atkCd > 0) return;
  P.atkCd = .8; c.lunge = .25; c.D.mouth = 1;
  const reach = c.radius + 2.2 * (c.spec.size || 1), dmg = c.spec.dmg * DMGM[c.stage] * 1.3, fx = Math.sin(c.face), fz = Math.cos(c.face);
  let hit = false;
  for (const e of enemies.slice()) {
    const dx = e.x - c.x, dz = e.z - c.z, d = Math.hypot(dx, dz);
    if (d - e.radius > reach || (d > .01 && (dx * fx + dz * fz) / d < .2)) continue;
    hitEnemy(e, dmg, c); hit = true;
  }
  if (hit) { SFX.hit(); shake = Math.max(shake, .3); } else SFX.swing();
}
function pickupItems(dt) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]; it.age += dt; const d = Math.hypot(it.x - P.x, it.z - P.z), type = it.type || 'meat';
    if (d < (SV.riding ? 3 : 1.6)) { P.inv[type]++; scene.remove(it.m); items.splice(i, 1); SFX.pick(); popNum(P.x, P.y + 2, P.z, '+1 ' + (LABEL[type] || type), 'heal'); continue; }
    if (d < 4) { it.x += (P.x - it.x) * dt * 4; it.z += (P.z - it.z) * dt * 4; }
    if (it.age > 150) { scene.remove(it.m); items.splice(i, 1); continue; }
    it.m.position.set(it.x, height(it.x, it.z) + .45 + Math.sin(time * 3 + it.t) * .12, it.z); it.m.rotation.y += dt * 2;
  }
}
function rideUpdate(dt) {
  const c = SV.riding;
  if (!c || c.state !== 'ok' || !companions.includes(c)) { dismount(true); updatePlayer(dt); return; }
  const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) { mx += fx; mz += fz; } if (keys.KeyS || keys.ArrowDown) { mx -= fx; mz -= fz; }
  if (keys.KeyD) { mx += rx; mz += rz; } if (keys.KeyA) { mx -= rx; mz -= rz; }
  cam.yaw += ((keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0)) * dt * 2.2;
  const len = Math.hypot(mx, mz), moving = len > .01;
  let sprint = (keys.ShiftLeft || keys.ShiftRight) && moving && !P.tired;
  if (sprint) { P.stam -= 14 * dt; if (P.stam <= 0) { P.stam = 0; P.tired = true; } } else P.stam = Math.min(P.maxStam, P.stam + 16 * dt);
  if (P.tired && P.stam > 30) P.tired = false;
  const spd = c.spec.speed * 1.2 * (sprint ? 1.45 : 1) * (height(c.x, c.z) < WATER - .2 ? .6 : 1);
  const ox = c.x, oz = c.z;
  moveEntity(c, (moving ? mx / len * spd : 0) + c.kx, (moving ? mz / len * spd : 0) + c.kz, dt);
  const kd = Math.min(1, dt * 6); c.kx -= c.kx * kd; c.kz -= c.kz * kd;
  if (moving) c.face += angDiff(c.face, Math.atan2(mx, mz)) * Math.min(1, dt * 8);
  c.curSpd = Math.hypot(c.x - ox, c.z - oz) / Math.max(dt, 1e-4); c.y = height(c.x, c.z);
  c.D.root.position.set(c.x, c.y, c.z); c.D.root.rotation.y = c.face; animDino(c.D, dt, c.curSpd, c.spec.speed * 1.5);
  c.lunge = Math.max(0, (c.lunge || 0) - dt); c.D.rig.rotation.x = Math.sin(c.lunge / .25 * Math.PI) * .3;
  if (c.flash > 0) { c.flash -= dt * 4; flashDino(c.D, Math.max(0, c.flash), 0xff3a2a); }
  // the rider
  P.inv_t -= dt; P.atkCd -= dt; P.actCd -= dt; if (P.swing > 0) P.swing -= dt;
  P.hunger -= dt * .2; if (P.hunger <= 0) { P.hunger = 0; P.hp -= 1.6 * dt; P.lastHit = 0; if (P.hp <= 0) { gameOver(); return; } }
  P.lastHit += dt; if (P.hunger > 40 && P.lastHit > 5) P.hp = Math.min(P.maxHp, P.hp + 1.3 * dt);
  const seat = (c.D.by + (c.spec.form === 'sauro' ? .55 : .5)) * c.scaleNow;
  P.x = c.x; P.z = c.z; P.y = c.y + seat; P.face = c.face;
  PM.g.position.set(P.x, P.y - .4, P.z); PM.g.rotation.y = P.face; PM.g.visible = true;
  PM.legL.rotation.set(-1.25, 0, -.4); PM.legR.rotation.set(-1.25, 0, .4);
  PM.armL.rotation.x = -.7; PM.armR.rotation.x = -.7; PM.hips.position.y = .95 + Math.abs(Math.sin(c.D.phase)) * .05;
  pickupItems(dt);
}
const _svHurtPlayer = hurtPlayer;
hurtPlayer = function (amt, src) {
  if (!P.alive || P.inv_t > 0) return;
  if (SV.tools.marmor) amt *= .55; else if (SV.tools.armor) amt *= .75;
  if (SV.riding && SV.riding.state === 'ok') { hurtComp(SV.riding, amt * .85, src); amt *= .15; }
  _svHurtPlayer(amt, src);
};
const _svUpdateCamera = updateCamera;
updateCamera = function (dt) {
  if (!SV.riding) { _svUpdateCamera(dt); return; }
  const d = cam.dist; cam.dist += 3 + (SV.riding.spec.size || 1);
  const y = P.y; P.y += .6; _svUpdateCamera(dt); P.y = y; cam.dist = d;
};

// ---------- base building ----------
const PIECES = {
  wwall:{name:'Wooden Wall',cost:{wood:8,fiber:3},hp:350,size:[3,2.4,.4],lvl:2,solid:true,desc:'A sturdy palisade.'},
  gate:{name:'Wooden Gate',cost:{wood:10,fiber:4},hp:400,size:[3,2.4,.35],lvl:3,solid:'wild',desc:'You and your dinos walk through. Wild dinos can’t.'},
  spikes:{name:'Spike Fence',cost:{wood:6,flint:3},hp:260,size:[3,1.1,.7],lvl:4,solid:true,spikes:true,desc:'Hurts wild dinos that push against it.'},
  swall:{name:'Stone Wall',cost:{stone:10,wood:3},hp:1100,size:[3,2.6,.55],lvl:5,solid:true,desc:'Three times tougher than wood.'},
  fire:{name:'Campfire',cost:{stone:5,wood:4},hp:200,size:[1.6,.8,1.6],lvl:1,solid:true,cook:true,desc:'Cook raw meat here.'},
  torch:{name:'Torch Post',cost:{wood:3,fiber:2},hp:100,size:[.45,2.3,.45],lvl:1,solid:true,desc:'Lights up your base at night.'},
  bed:{name:'Sleeping Bed',cost:{fiber:12,wood:6,hide:4},hp:200,size:[1.4,.55,2.4],lvl:3,solid:true,bed:true,desc:'You wake up here if you faint.'},
  garden:{name:'Berry Garden',cost:{wood:6,fiber:4,berry:3},hp:150,size:[2.4,.4,2.4],lvl:2,solid:false,garden:true,desc:'Grows a berry every 25 seconds, up to 6. E to harvest.'},
  box:{name:'Storage Box',cost:{wood:12,fiber:6},hp:300,size:[1.3,.9,.85],lvl:4,solid:true,box:true,desc:'Keeps your things safe, even if you faint. E to open.'},
  forge:{name:'Forge',cost:{stone:20,wood:8,hide:4,flint:4},hp:600,size:[1.7,1.9,1.7],lvl:8,solid:true,forge:true,desc:'Smelts metal ore into ingots. Load ore and wood with E.'},
  mwall:{name:'Metal Wall',cost:{ingot:6,stone:4},hp:3200,size:[3,2.7,.35],lvl:14,solid:true,desc:'The toughest wall. Raiders struggle to break it.'},
};
const PIECE_KEYS = Object.keys(PIECES);
PIECE_KEYS.forEach(k => { PIECES[k].id = 'p:' + k; });
const PKEYS = ['1','2','3','4','5','6','7','8','9','0','-'];
const flameMats = [0xff6a1a, 0xffb02e, 0xfff07a].map(c => new THREE.MeshBasicMaterial({color:c}));
function makePiece(type, ghost) {
  const g = new THREE.Group(), [w, h, d] = PIECES[type].size, flames = [];
  const m = c => ghost || toon(c, {flatShading:true});
  if (type === 'wwall' || type === 'gate') {
    const n = 6;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + w / n * (i + .5), ph = h * (type === 'gate' ? .92 : 1) + (i % 2 ? .1 : 0);
      part(BOX, m(i % 2 ? 0x9a6a3c : 0x8a5c32), g, x, ph / 2, 0, w / n * .92, ph, d);
      if (type === 'wwall') part(CONE, m(0x9a6a3c), g, x, ph + .18, 0, w / n * .45, .36, d * .6);
    }
    for (const y of [.25, .75]) part(BOX, m(0x6e4a2c), g, 0, h * y, d * .55, w, .16, .1);
    if (type === 'gate') { const b = part(BOX, m(0x6e4a2c), g, 0, h / 2, d * .62, Math.hypot(w, h) * .85, .16, .1); b.rotation.z = Math.atan2(h, w); part(SG, m(0xd8ad5b), g, w * .3, h / 2, d * .7, .08); }
  } else if (type === 'swall') {
    for (let r = 0; r < 4; r++) for (let i = 0; i < 3; i++)
      part(BOX, m([0xa3a6ad, 0x9a9890, 0xb1aea4][(r + i) % 3]), g, (i - 1) * w / 3 + (r % 2 ? .12 : -.12) * (i === 1 ? 1 : 0), h / 4 * (r + .5), 0, w / 3 * .94, h / 4 * .9, d * (r % 2 ? 1 : .94));
  } else if (type === 'spikes') {
    const log = part(CYL, m(0x7a5232), g, 0, .3, 0, .18, w, .18); log.rotation.z = Math.PI / 2;
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { const sp = part(CONE, m(0xc9b48a), g, -w / 2 + w / 6 * i, .55, s * .12, .07, .9, .07); sp.rotation.x = s * .55; }
  } else if (type === 'fire') {
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; part(new THREE.DodecahedronGeometry(1, 0), m(0x9a968a), g, Math.cos(a) * .65, .12, Math.sin(a) * .65, .2, .16, .2); }
    for (let i = 0; i < 3; i++) { const l = part(CYL, m(0x7a5232), g, 0, .18, 0, .08, .9, .08); l.rotation.set(Math.PI / 2, i * 1.05, 0); }
    if (!ghost) [[.32, .9], [.2, .65], [.1, .4]].forEach(([r, fh], i) => { const f = new THREE.Mesh(new THREE.ConeGeometry(r, fh, 6), flameMats[i]); f.position.y = .2 + fh / 2; g.add(f); flames.push(f); });
  } else if (type === 'torch') {
    part(CYL, m(0x7a5232), g, 0, h / 2, 0, .08, h, .08);
    part(CYL, m(0x5a3420), g, 0, h, 0, .16, .18, .16);
    if (!ghost) { const f = new THREE.Mesh(new THREE.ConeGeometry(.16, .5, 6), flameMats[1]); f.position.y = h + .3; g.add(f); flames.push(f); const f2 = new THREE.Mesh(new THREE.ConeGeometry(.08, .3, 6), flameMats[2]); f2.position.y = h + .25; g.add(f2); flames.push(f2); }
  } else if (type === 'garden') {
    part(BOX, m(0x6e4a2c), g, 0, .12, 0, w, .24, d);
    for (const s of [-1, 1]) { part(BOX, m(0x8a5c32), g, s * w / 2, .2, 0, .16, .4, d + .16); part(BOX, m(0x8a5c32), g, 0, .2, s * d / 2, w, .4, .16); }
    const berries = [];
    for (const [bx, bz] of [[-.55, -.5], [.55, -.4], [0, .55]]) {
      part(SG, m(0x4f9a3e), g, bx, .5, bz, .42, .34, .42);
      if (!ghost) for (const k of [0, 1]) { const b = part(SG, toon(0xe8304a, {emissive:0x3a0010}), g, bx + (k ? .25 : -.2), .7, bz + (k ? .12 : -.15), .1); b.visible = false; berries.push(b); }
    }
    g.userData.berries = berries;
  } else if (type === 'box') {
    part(BOX, m(0x8a5c32), g, 0, h * .42, 0, w, h * .84, d);
    part(BOX, m(0x9a6a3c), g, 0, h * .9, 0, w * 1.04, h * .16, d * 1.04);
    for (const s of [-1, 1]) part(BOX, m(0x5a3420), g, s * w * .36, h * .45, 0, .1, h * .9, d * 1.02);
    part(BOX, m(0xd8ad5b), g, 0, h * .72, d * .52, .2, .2, .05);
  } else if (type === 'forge') {
    part(CYL, m(0x8d8a84), g, 0, h * .32, 0, w * .5, h * .64, d * .5);
    part(CONE, m(0x77746e), g, 0, h * .8, 0, w * .45, h * .4, d * .45);
    part(CYL, m(0x5f5c57), g, 0, h * 1.02, 0, .2, .3, .2);
    part(BOX, m(0x2a201a), g, 0, h * .26, d * .42, .62, .44, .12);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; part(new THREE.DodecahedronGeometry(1, 0), m(0x9a968a), g, Math.cos(a) * w * .5, .1, Math.sin(a) * d * .5, .2, .14, .2); }
    if (!ghost) {
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(.5, .32), new THREE.MeshBasicMaterial({color:0xff7a1a, transparent:true, opacity:.15}));
      glow.position.set(0, h * .26, d * .49); g.add(glow); g.userData.glow = glow;
    }
  } else if (type === 'mwall') {
    for (let i = 0; i < 3; i++) {
      part(BOX, m([0x8d97a3, 0x7f8994, 0x96a0ab][i]), g, (i - 1) * w / 3, h / 2, 0, w / 3 * .96, h, d);
      for (const y of [.15, .85]) for (const x of [-.35, .35]) part(SG, m(0x5f6670), g, (i - 1) * w / 3 + x * w / 3, h * y, d * .55, .06);
    }
    part(BOX, m(0x5f6670), g, 0, h, 0, w, .12, d * 1.2);
  } else if (type === 'bed') {
    part(BOX, m(0x7a5232), g, 0, .15, 0, w, .3, d);
    part(BOX, m(0x7fae5a), g, 0, .38, -.1, w * .9, .16, d * .78);
    part(BOX, m(0xfff1d8), g, 0, .45, d * .38, w * .7, .14, .35);
    part(BOX, m(0xc0392b), g, 0, .46, -.35, w * .92, .06, d * .45);
  }
  if (ghost) g.traverse(o => { o.castShadow = false; o.receiveShadow = false; });
  g.userData.flames = flames;
  return g;
}
function structureY(s) {
  const [w, , d] = PIECES[s.type].size; let lo = Infinity;
  for (const [px, pz] of footprint(s.type, s.x, s.z, s.rot)) lo = Math.min(lo, height(px, pz));
  return Math.min(lo, height(s.x, s.z)) - .05 + (w < 1 && d < 1 ? 0 : 0);
}
function footprint(type, x, z, rot) {
  const [w, , d] = PIECES[type].size, c = Math.cos(rot), s = Math.sin(rot), pts = [];
  for (let i = -1; i <= 1; i += .5) for (let j = -1; j <= 1; j++) { const lx = i * w / 2, lz = j * d / 2; pts.push([x + lx * c + lz * s, z - lx * s + lz * c]); }
  return pts;
}
function toLocal(s, px, pz) { const dx = px - s.x, dz = pz - s.z, c = Math.cos(s.rot), sn = Math.sin(s.rot); return [dx * c - dz * sn, dx * sn + dz * c]; }
function pointInPiece(s, px, pz, pad) { const [w, , d] = PIECES[s.type].size, [lx, lz] = toLocal(s, px, pz); return Math.abs(lx) < w / 2 + pad && Math.abs(lz) < d / 2 + pad; }
function addStructure(s, list) {
  s.mesh = makePiece(s.type); s.mesh.position.set(s.x, structureY(s), s.z); s.mesh.rotation.y = s.rot;
  if (s.type === 'garden') { s.berries = s.berries || 0; refreshGarden(s); }
  scene.add(s.mesh); list.push(s); return s;
}
function refreshGarden(s) { (s.mesh.userData.berries || []).forEach((b, i) => { b.visible = i < s.berries; }); }
function updateGardens(dt) {
  for (const s of SV.mine) {
    if (s.type !== 'garden') continue;
    s.gt = (s.gt || 0) + dt;
    if (s.gt >= 25) { s.gt = 0; if (s.berries < 6) { s.berries++; refreshGarden(s); } }
  }
}
function removeStructure(s, list) {
  scene.remove(s.mesh); const i = list.indexOf(s); if (i >= 0) list.splice(i, 1);
  if (list === SV.mine && SV.bed === s.id) SV.bed = null;
}
function allStructures() { const a = SV.mine.slice(); for (const l of SV.remote.values()) a.push(...l); return a; }
// Push a moving creature or explorer out of solid base pieces (called from moveEntity).
function structCollide(o, nx, nz) {
  for (const s of SV.all) {
    const pc = PIECES[s.type];
    if (!pc.solid || (pc.solid === 'wild' && !o.key)) continue;
    const [w, , d] = pc.size, hw = w / 2 + o.radius, hd = d / 2 + o.radius;
    let [lx, lz] = toLocal(s, nx, nz);
    if (Math.abs(lx) >= hw || Math.abs(lz) >= hd) continue;
    if (hw - Math.abs(lx) < hd - Math.abs(lz)) lx = Math.sign(lx || 1) * hw; else lz = Math.sign(lz || 1) * hd;
    const c = Math.cos(s.rot), sn = Math.sin(s.rot);
    nx = s.x + lx * c + lz * sn; nz = s.z - lx * sn + lz * c;
    if (o.key && !o.remote) {
      o._blockedBy = s;
      if (pc.spikes && time - (o._spikeT || -9) > .7) {
        o._spikeT = time; o.hp -= 7; o.flash = 1; o.barT = 3;
        popNum(o.x, o.y + o.D.top * o.spec.size, o.z, 7);
        if (o.hp <= 0) { killEnemy(o, null); break; }
      }
    }
  }
  return [nx, nz];
}
function damageStructure(s, dmg) {
  s.hp -= dmg;
  if (Math.hypot(s.x - P.x, s.z - P.z) < 35) noise(.14, .16, 380);
  burst(s.x, s.mesh.position.y + 1, s.z, s.type === 'swall' ? 0x9a968a : s.type === 'mwall' ? 0xc0c8d0 : 0x8a5a2b, 5, 3, .12, .6);
  if (s.hp <= 0) {
    if (s.type === 'box' && s.store) { const any = Object.values(s.store).some(v => v > 0); if (any) addBag(s.x, s.z, s.store, []); }
    removeStructure(s, SV.mine);
    toast(`Your ${PIECES[s.type].name} was destroyed!`, 'bad'); SFX.bad();
  } else if (time > SV.attackWarnT) { SV.attackWarnT = time + 12; toast('Wild dinos are attacking your base!', 'bad'); }
  SV.saveT = Math.min(SV.saveT, 2);
}
function damageStructureAny(s, dmg, e) {
  if (SV.mine.includes(s)) { damageStructure(s, dmg); return; }
  burst(s.x, s.mesh.position.y + 1, s.z, 0x8a5a2b, 4, 3, .12, .5);
  if (Math.hypot(s.x - P.x, s.z - P.z) < 35) noise(.14, .16, 380);
  if (net.on && s.owner) netSend({t:'hurt', to:s.owner, sid:s.id, dmg:Math.round(dmg), ex:r2(e.x), ez:r2(e.z)});
}
// Other explorers' bases arrive inside their state messages.
function myStructuresCompact() { return SV.mine.map(s => [s.id, PIECE_KEYS.indexOf(s.type), Math.round(s.x * 10), Math.round(s.z * 10), ((Math.round(s.rot / (Math.PI / 4)) % 8) + 8) % 8, Math.max(1, Math.round(s.hp))]); }
function syncRemoteStructures(pid, st) {
  if (!Array.isArray(st)) return;
  const key = JSON.stringify(st); if (SV.remoteKey.get(pid) === key) return;
  SV.remoteKey.set(pid, key);
  const list = SV.remote.get(pid) || [], keep = new Set();
  for (const row of st.slice(0, 150)) {
    if (!Array.isArray(row)) continue;
    const [id, ti, x10, z10, r8, hp] = row, type = PIECE_KEYS[ti];
    if (!type || typeof id !== 'string') continue;
    keep.add(id);
    const x = x10 / 10, z = z10 / 10, rot = r8 * Math.PI / 4;
    let s = list.find(q => q.id === id);
    if (s && (s.type !== type || s.x !== x || s.z !== z || s.rot !== rot)) { removeStructure(s, list); s = null; }
    if (!s) s = addStructure({id, type, x, z, rot, hp, owner:pid}, list);
    s.hp = hp;
  }
  for (const s of list.slice()) if (!keep.has(s.id)) removeStructure(s, list);
  SV.remote.set(pid, list);
}
function clearRemoteStructures(pid) { (SV.remote.get(pid) || []).slice().forEach(s => removeStructure(s, SV.remote.get(pid))); SV.remote.delete(pid); SV.remoteKey.delete(pid); }

const ghostOk = new THREE.MeshBasicMaterial({color:0x7dff9a, transparent:true, opacity:.45, depthWrite:false}); ghostOk.userData.noOutline = true;
function enterBuild() {
  hint('build');
  const first = PIECE_KEYS.find(k => svKnows(PIECES[k])) || 'fire';
  SV.build = {type:first, rot:0, ghost:null}; setGhost(); renderBuild(); $('buildP').hidden = false; $('goals').style.visibility = 'hidden';
}
function exitBuild() { if (!SV.build) return; if (SV.build.ghost) scene.remove(SV.build.ghost); SV.build = null; $('buildP').hidden = true; $('goals').style.visibility = ''; }
function setGhost() { const b = SV.build; if (b.ghost) scene.remove(b.ghost); b.ghost = makePiece(b.type, ghostOk); scene.add(b.ghost); }
function selectPiece(i) { const k = PIECE_KEYS[i]; if (!k || !SV.build) return; SV.build.type = k; setGhost(); renderBuild(); }
function buildPose() {
  const pc = PIECES[SV.build.type], fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), dist = 2 + Math.max(pc.size[2], pc.size[0] > 2 ? 1 : .6);
  return {x:Math.round((P.x + fx * dist) * 2) / 2, z:Math.round((P.z + fz * dist) * 2) / 2, rot:Math.round(cam.yaw / (Math.PI / 4)) * Math.PI / 4 + SV.build.rot * Math.PI / 4};
}
function placeProblem(type, x, z, rot) {
  const pts = footprint(type, x, z, rot), hs = pts.map(p => height(p[0], p[1]));
  if (Math.min(...hs) < WATER + .15) return 'Too close to water.';
  if (Math.max(...hs) - Math.min(...hs) > 1.3) return 'The ground is too steep here.';
  if (Math.hypot(x - NEST.x, z - NEST.z) < 3.6 || Math.hypot(x - fire.x, z - fire.z) < 2.2) return 'Too close to the camp nest.';
  const spots = [radioStation, sanctuary, ...landmarks].filter(Boolean);
  if (spots.some(p => Math.hypot(x - p.x, z - p.z) < 3.5)) return 'Too close to a landmark.';
  for (const [px, pz] of pts) {
    for (const n of nodes) if (n.amt > 0 && Math.hypot(px - n.x, pz - n.z) < n.r + .15) return 'A tree or rock is in the way.';
    for (const s of SV.all) if (pointInPiece(s, px, pz, -.12)) return 'That overlaps another piece.';
  }
  return null;
}
function updateGhost() {
  const b = SV.build, {x, z, rot} = buildPose(), pc = PIECES[b.type];
  const why = !svKnows(pc) ? `Learn it first: crafting (C), level ${pc.lvl}.` : !svAfford(pc.cost) ? `Needs ${costText(pc.cost)}.` : placeProblem(b.type, x, z, rot);
  ghostOk.color.setHex(why ? 0xff6a5a : 0x7dff9a);
  const el = $('buildWhy'); if (el.textContent !== (why || 'Click to place.')) { el.textContent = why || 'Click to place.'; el.className = why ? 'bad' : ''; }
  b.ghost.position.set(x, structureY({type:b.type, x, z, rot}), z); b.ghost.rotation.y = rot;
}
function placePiece() {
  const b = SV.build, pc = PIECES[b.type];
  if (!svKnows(pc)) { toast(`Learn the ${pc.name} engram first (C, level ${pc.lvl}).`, 'bad'); SFX.bad(); return; }
  if (!svAfford(pc.cost)) { toast(`${pc.name} needs ${costText(pc.cost)}.`, 'bad'); SFX.bad(); return; }
  const {x, z, rot} = buildPose(), why = placeProblem(b.type, x, z, rot);
  if (why) { toast(why, 'bad'); SFX.bad(); return; }
  if (SV.mine.length >= 120) { toast('You have built the maximum of 120 pieces.', 'bad'); return; }
  svPay(pc.cost);
  const s = addStructure({id:'s' + (++SV.sid), type:b.type, x, z, rot, hp:pc.hp, owner:'me'}, SV.mine);
  SV.all = allStructures();
  SFX.craft(); burst(x, s.mesh.position.y + 1, z, 0xa0703d, 10, 3, .12, .7); gainXP(3);
  if (pc.bed) { SV.bed = s.id; toast('Bed placed. You will wake up here if you faint.', 'good'); }
  if (pc.garden) hint('garden');
  if (SV.mine.filter(q => q.type === 'wwall' || q.type === 'swall' || q.type === 'gate').length >= 6) goal('base');
  SV.saveT = Math.min(SV.saveT, 3); renderBuild();
}
function demolish() {
  const {x, z} = buildPose();
  let best = null, bd = 3;
  for (const s of SV.mine) { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; best = s; } }
  if (!best) { toast('Aim at one of your own pieces to take it down.'); return; }
  if (best.store && Object.values(best.store).some(v => v > 0)) { toast('Empty the storage box first.', 'bad'); return; }
  if (best.ore || best.ingots) { toast('Take everything out of the forge first.', 'bad'); return; }
  const cost = PIECES[best.type].cost;
  for (const [k, v] of Object.entries(cost)) P.inv[k] += Math.floor(v / 2);
  removeStructure(best, SV.mine); SV.all = allStructures(); SFX.chop();
  toast(`Took down your ${PIECES[best.type].name}. Half the materials came back.`); SV.saveT = Math.min(SV.saveT, 3);
}
function renderBuild() {
  if (!SV.build) return;
  $('buildList').innerHTML = PIECE_KEYS.map((k, i) => {
    const pc = PIECES[k], locked = !svKnows(pc), ok = svAfford(pc.cost), sel = SV.build.type === k;
    return `<div class="bpiece ${sel ? 'sel' : ''} ${locked ? 'lock' : ok ? '' : 'no'}"><kbd>${PKEYS[i]}</kbd><strong>${pc.name}</strong><span>${locked ? `Learn in crafting (C) · level ${pc.lvl}` : costText(pc.cost)}</span></div>`;
  }).join('');
  $('buildDesc').textContent = PIECES[SV.build.type].desc;
}

// ---------- character panel ----------
const STAT_DEFS = [
  {k:'hp', name:'Health', desc:() => `${P.maxHp} max · +10 per point`},
  {k:'stam', name:'Stamina', desc:() => `${P.maxStam} max · +10 per point`},
  {k:'melee', name:'Damage', desc:() => `${Math.round(P.meleeMul * 100)}% · +8% per point`},
  {k:'speed', name:'Speed', desc:() => `${Math.round(P.spdMul * 100)}% · +3% per point`},
];
function renderChar() {
  const need = xpNeed(SV.level);
  $('charBody').innerHTML = `<div class="lvlbig">Level ${SV.level}</div><div class="track xp"><i style="width:${SV.xp / need * 100}%"></i></div>
    <p class="charnote">${SV.xp} / ${need} XP · <b>${SV.points}</b> point${SV.points === 1 ? '' : 's'} to spend</p>` +
    STAT_DEFS.map((s, i) => `<button class="statbtn" data-i="${i}" ${SV.points ? '' : 'disabled'}><kbd>${i + 1}</kbd><strong>${s.name}</strong><span>${s.desc()}</span><em>${SV.stats[s.k]}</em></button>`).join('') +
    `<p class="charnote">Earn XP by gathering, crafting, building, hatching, taming and fighting.</p>`;
}
function spendPoint(i) {
  const s = STAT_DEFS[i]; if (!s || SV.points <= 0) return;
  SV.points--; SV.stats[s.k]++; applyStats();
  if (s.k === 'hp') P.hp = Math.min(P.maxHp, P.hp + 10);
  SFX.pick(); renderChar(); SV.saveT = Math.min(SV.saveT, 2);
}
function closePanels() { ['craft', 'book', 'charP'].forEach(id => $(id).hidden = true); }
function togglePanel(id) {
  const open = $(id).hidden; closePanels(); if (!open) return;
  $(id).hidden = false;
  if (id === 'craft') renderCraft(); if (id === 'charP') renderChar();
  // Free the mouse so the panel can be clicked, without triggering the pause screen.
  everLocked = false; SV.relock = true; try { document.exitPointerLock(); } catch (e) {}
}

// ---------- water ----------
function nearWater() {
  if (height(P.x, P.z) < WATER) return true;
  for (let a = 0; a < 8; a++) { const x = P.x + Math.cos(a * .785) * 1.8, z = P.z + Math.sin(a * .785) * 1.8; if (height(x, z) < WATER - .15) return true; }
  return false;
}
function drinkWater() {
  SV.water = Math.min(100, SV.water + 35); if (SV.tools.skin) SV.skin = 3;
  tone(520, .12, 'sine', .08, 380); tone(480, .12, 'sine', .08, 340, .12);
  toast(SV.tools.skin ? 'Refreshing! Your waterskin is full too.' : 'Refreshing!');
}
function drinkSkin() {
  if (!SV.tools.skin) { toast('Drink at the water’s edge (E), or craft a Waterskin.'); return; }
  if (SV.skin <= 0) { toast('Your waterskin is empty. Refill it at water (E).', 'bad'); return; }
  if (SV.water > 96) { toast("You're not thirsty."); return; }
  SV.skin--; SV.water = Math.min(100, SV.water + 35); tone(520, .12, 'sine', .08, 380);
}

// ---------- supply bags ----------
const bagMat = toon(0x8a5a33);
function addBag(x, z, inv, carry) {
  const g = new THREE.Group(); part(SG, bagMat, g, 0, .45, 0, .45, .4, .4); part(CYL, toon(0xd8ad5b), g, 0, .85, 0, .12, .12, .12);
  const beam = new THREE.Mesh(BEAM_GEO, new THREE.MeshBasicMaterial({color:0xd8ad5b, transparent:true, opacity:.3, depthWrite:false, blending:THREE.AdditiveBlending, fog:false})); beam.position.y = 17; g.add(beam);
  g.position.set(x, height(x, z), z); scene.add(g);
  SV.bags.push({x, z, inv, carry, m:g});
}
function takeBag(b) {
  for (const [k, v] of Object.entries(b.inv)) P.inv[k] = (P.inv[k] || 0) + v;
  for (const sp of b.carry) if (P.carry.length < 3) P.carry.push(sp);
  updateCarry(); scene.remove(b.m); SV.bags.splice(SV.bags.indexOf(b), 1); SFX.pick(); toast('You got your supplies back.', 'good');
}

// ---------- items ----------
const ITEM_LOOK = {hide:[0x9c6b43, [.34, .06, .28]], flint:[0x55565e, [.14, .18, .1]]};
function dropItem(type, x, z, n) {
  const [c, s] = ITEM_LOOK[type];
  for (let i = 0; i < n; i++) {
    const g = new THREE.Group(); const m = part(type === 'flint' ? OCT : BOX, toon(c, {flatShading:true}), g, 0, 0, 0, s[0], s[1], s[2]); m.rotation.y = rand(0, 3);
    const it = {x:x + rand(-1.2, 1.2), z:z + rand(-1.2, 1.2), m:g, t:rand(0, 6), age:0, type};
    g.position.set(it.x, height(it.x, it.z) + .4, it.z); scene.add(g); items.push(it);
  }
}
const _svKillFx = killFx;
killFx = function (e) { _svKillFx(e); const info = TAME_INFO[e.key]; if (info) dropItem('hide', e.x, e.z, info.hide); };
const _svKillRewards = killRewards;
killRewards = function (src) { _svKillRewards(src); gainXP(10); };
// Eggs of tamed wild kinds reuse the egg art: lend the species to the egg code for one call.
function withSpec(sp, fn) {
  if (SPECIES[sp] || !TAMED[sp]) return fn();
  SPECIES[sp] = {...TAMED[sp], weight:0}; try { return fn(); } finally { delete SPECIES[sp]; }
}
const _svEggTex = eggTex, _svMakeEgg = makeEgg;
eggTex = sp => withSpec(sp, () => _svEggTex(sp));
makeEgg = (sp, beacon) => withSpec(sp, () => _svMakeEgg(sp, beacon));
const _svHatchEgg = hatchEgg;
hatchEgg = function (sp, x, z) {
  const lvl = (SV.breedLvl[sp] || []).shift() || 1;
  if (TAMED[sp]) { // a bred baby of a tamed wild kind
    const c = spawnCompanion(sp, x, z, {stage:0, lvl}); c.scaleNow = .1; c.happy = 2;
    burst(x, NEST.y + .6, z, 0xfff4dc, 18, 4, .14, 1); hearts(x, NEST.y + 1.5, z, 4); SFX.hatch(); setTimeout(SFX.squeak, 350);
    const k = document.querySelector('#hatch .k'); if (k) { k.textContent = 'A bred baby hatched!'; setTimeout(() => { k.textContent = 'A new friend hatched!'; }, 4500); }
    hatchBanner(c.name, c.spec); stats.hatched++; goal('hatch');
  } else {
    _svHatchEgg(sp, x, z);
    const c = companions[companions.length - 1]; if (c && c.sp === sp && !c.lvl) { c.lvl = lvl; c.mateCd = 60; }
  }
  gainXP(15); SV.saveT = Math.min(SV.saveT, 2);
};
// Two adults of the same kind in your pack, kept close for a while, lay an egg.
const MATE_TIME = 40, MATE_COOLDOWN = 240;
function updateBreeding(dt) {
  const adults = companions.filter(c => c.state === 'ok' && c.stage === 2 && !c.ridden);
  for (const c of adults) { c.mateCd = (c.mateCd ?? 60) - dt; }
  const used = new Set();
  for (const a of adults) {
    if (used.has(a) || a.mateCd > 0) continue;
    const b = adults.find(o => o !== a && !used.has(o) && o.sp === a.sp && o.mateCd <= 0 && Math.hypot(o.x - a.x, o.z - a.z) < 6);
    if (!b) { a.mate = 0; continue; }
    used.add(a); used.add(b);
    a.mate = (a.mate || 0) + dt; hint('breed');
    if (Math.floor(a.mate / 3) !== Math.floor((a.mate - dt) / 3)) { hearts(a.x, a.y + 1.5 * a.scaleNow + 1, a.z, 1); hearts(b.x, b.y + 1.5 * b.scaleNow + 1, b.z, 1); }
    if (a.mate >= MATE_TIME) {
      a.mate = 0; a.mateCd = b.mateCd = MATE_COOLDOWN;
      const lvl = Math.round(((a.lvl || 1) + (b.lvl || 1)) / 2) + (Math.random() < .25 ? 2 : 0);
      layEgg(a.sp, (a.x + b.x) / 2, (a.z + b.z) / 2, lvl);
      toast(`${a.name} and ${b.name} laid an egg! Pick it up and warm it in the nest.`, 'good'); SFX.squeak();
    }
  }
}
function layEgg(sp, x, z, lvl) {
  const m = makeEgg(sp, false); m.scale.setScalar(.85); m.position.set(x, height(x, z) + .5, z); scene.add(m);
  SV.eggs.push({sp, x, z, lvl, m, t:rand(0, 6)});
}
function takeLaidEgg(g) {
  if (P.carry.length >= 3) { toast('Your pack fits 3 eggs. Take them to the nest first.'); return; }
  P.carry.push(g.sp); (SV.breedLvl[g.sp] = SV.breedLvl[g.sp] || []).push(g.lvl);
  updateCarry(); scene.remove(g.m); SV.eggs.splice(SV.eggs.indexOf(g), 1); SFX.pick();
  toast(`Picked up a ${specOf(g.sp).name} egg (Lv ${g.lvl}). Warm it in the nest.`, 'good');
}
const _svGather = gather;
gather = function (n) {
  const tree = n.type === 'tree'; _svGather(n);
  if (!tree && Math.random() < (SV.tools.pick ? .4 : .15)) { P.inv.flint++; popNum(n.x, n.y + 2.7, n.z, '+1 flint', 'heal'); }
  if (tree && Math.random() < .3) P.inv.fiber++;
  gainXP(1);
};

// ---------- interaction ----------
const _svFindInteract = findInteract;
findInteract = function () {
  if (SV.riding || SV.build) return null;
  for (const e of enemies) if (e.ko && Math.hypot(e.x - P.x, e.z - P.z) < e.radius + 2.2) {
    const info = TAME_INFO[e.key], food = P.inv.kibble > 0 ? 'kibble' : info.food === 'meat' ? 'meat' : 'berries';
    return {kind:'sv', label:`Feed the sleeping ${e.spec.name} ${food} · tamed ${Math.floor((e.tame || 0) * 100)}%${e.remote ? '' : ` · wakes in ${Math.ceil(e.koT)}s`}${P.inv.tonic > 0 ? ' · T: tonic' : ''}`, act:() => svFeed(e)};
  }
  for (const b of SV.bags) if (Math.hypot(b.x - P.x, b.z - P.z) < 2.5) return {kind:'sv', label:'Pick up your supplies', act:() => takeBag(b)};
  for (const g of SV.eggs) if (Math.hypot(g.x - P.x, g.z - P.z) < 2.2) return {kind:'sv', label:`Pick up the ${specOf(g.sp).name} egg (Lv ${g.lvl})`, act:() => takeLaidEgg(g)};
  for (const s of SV.mine) if (s.type === 'garden' && s.berries > 0 && Math.hypot(s.x - P.x, s.z - P.z) < 2.4)
    return {kind:'sv', label:`Harvest ${s.berries} berr${s.berries > 1 ? 'ies' : 'y'}`, act:() => { const n = s.berries; P.inv.berry += n; s.berries = 0; refreshGarden(s); SFX.pick(); gainXP(n); popNum(s.x, s.mesh.position.y + 1.4, s.z, `+${n} berries`, 'heal'); }};
  const base = _svFindInteract(); if (base) return base;
  for (const s of SV.all) {
    const d = Math.hypot(s.x - P.x, s.z - P.z), pc = PIECES[s.type];
    if (pc.cook && d < 2.6 && P.inv.meat > 0) return {kind:'sv', label:`Cook ${P.inv.meat} raw meat`, act:() => { const n = P.inv.meat; P.inv.cooked += n; P.inv.meat = 0; SFX.craft(); gainXP(n); toast(`Cooked ${n} meat. Press F to eat.`, 'good'); }};
    if (pc.bed && d < 2.4 && SV.mine.includes(s)) return {kind:'sv', label:SV.bed === s.id ? 'Your bed · you wake up here' : 'Make this your respawn bed', act:() => { SV.bed = s.id; toast('You will wake up at this bed.', 'good'); }};
  }
  if (nearWater()) return {kind:'sv', label:'Drink water', act:drinkWater};
  return null;
};
const _svInteract = interact;
interact = function () {
  const it = curInt;
  if (it && it.kind === 'sv') { if (!P.alive || P.actCd > 0) return; P.actCd = .35; it.act(); return; }
  const berries = P.inv.berry; _svInteract();
  if (P.inv.berry > berries) { P.inv.fiber++; gainXP(1); }
};

// ---------- death, respawn ----------
const _svGameOver = gameOver;
gameOver = function () {
  if (!P.alive) return;
  if (SV.riding) dismount(true); exitBuild(); closePanels();
  const inv = {...P.inv}, carry = [...P.carry];
  if (Object.values(inv).some(v => v > 0) || carry.length) addBag(P.x, P.z, inv, carry);
  for (const k in P.inv) P.inv[k] = 0; P.carry = []; updateCarry();
  _svGameOver();
  const bed = SV.bed && SV.mine.find(s => s.id === SV.bed);
  $('respawnBtn').textContent = bed ? 'Wake up in your bed' : 'Wake up at camp';
  $('overMsg').textContent += ' You keep your level, tools, tamed dinos and base. Your supplies are in a bag where you fell.';
};
function svRespawn() {
  const bed = SV.bed && SV.mine.find(s => s.id === SV.bed);
  const at = bed ? {x:bed.x + Math.sin(bed.rot) * 1.8, z:bed.z + Math.cos(bed.rot) * 1.8} : {x:4 + rand(-2, 2), z:6 + rand(-1, 1)};
  Object.assign(P, {x:at.x, z:at.z, y:height(at.x, at.z), vy:0, alive:true, hp:P.maxHp * .7, hunger:70, stam:P.maxStam, inv_t:2.5, kx:0, kz:0, swing:0, tired:false});
  SV.water = 70; PM.g.visible = true;
  $('over').hidden = true; $('hud').hidden = false; state = 'play'; lockPointer(); canvas.focus();
  toast(bed ? 'You wake up in your bed.' : 'You wake up at camp.', 'good');
  if (SV.bags.length) toast('Your supplies are in a bag where you fainted. Look for the gold beam.');
  SV.saveT = 2;
}

// ---------- saving (solo) ----------
const SAVE_KEY = 'ev_survival_v1';
function svSave() {
  if (net.on || state === 'title' || !P.alive) return false;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      v:1, day, dayT, story:storySnapshot(), warm:warmStones, disc:[...discovered], goals:GOALS.filter(g => g.done).map(g => g.id),
      P:{x:r2(P.x), z:r2(P.z), hp:Math.round(P.hp), hunger:Math.round(P.hunger), inv:P.inv, weapon:P.weapon},
      SV:{level:SV.level, xp:SV.xp, points:SV.points, stats:SV.stats, tools:SV.tools, water:Math.round(SV.water), skin:SV.skin, bed:SV.bed, sid:SV.sid, hints:[...SV.hints], ep:SV.ep, known:[...SV.known], bowAmmo:SV.bowAmmo},
      comps:companions.map(c => ({sp:c.sp, stage:c.stage, xp:Math.round(c.xp), name:c.name, mode:c.mode, lvl:c.lvl || 1, imp:r2(c.imp || 0), txp:Math.round(c.txp || 0)})),
      st:SV.mine.map(s => [s.id, s.type, r2(s.x), r2(s.z), r2(s.rot), Math.round(s.hp), s.berries || 0, {store:s.store, ore:s.ore, fuel:s.fuel, ingots:s.ingots}]),
      fr:typeof frSave === 'function' ? frSave() : null,
      eggs:SV.eggs.map(g => [g.sp, r2(g.x), r2(g.z), g.lvl]), breedLvl:SV.breedLvl,
      nest:nestEggs.map(e => [e.sp, r2(e.p)]),
    }));
    return true;
  } catch (e) { return false; }
}
// Pause menu: save, or save and go back to the title screen.
function pauseSave() {
  if (net.on) { toast('Co-op expeditions are not saved. Your own solo game is saved separately.'); return; }
  if (!P.alive) { toast('Wake up first, then save.', 'bad'); return; }
  if (svSave()) { toast('Game saved. Choose Continue solo on the title screen to pick it back up.', 'good'); SFX.pick(); }
  else toast('Could not save. Your browser may be blocking storage for this page.', 'bad');
}
function pauseQuit() {
  const btn = $('quitBtn');
  if (!net.on && !P.alive && !btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Quit without saving?'; return; }
  if (!net.on && P.alive && !svSave()) { if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Save failed · quit anyway?'; return; } }
  location.href = location.pathname; // back to the title screen; leaving also ends a co-op connection
}
function setMute(m) { muted = m; const b = $('muteBtn'); if (b) b.textContent = muted ? 'Sound: off' : 'Sound: on'; }
const _svPause = pause;
pause = function (on) {
  _svPause(on);
  if (state !== 'paused') return;
  const q = $('quitBtn'); delete q.dataset.sure;
  q.textContent = net.on ? 'Leave expedition' : 'Save & quit to menu';
  $('saveBtn').hidden = net.on; setMute(muted);
};
function svLoadData() { try { const d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return d && d.v === 1 ? d : null; } catch (e) { return null; } }
function applySave(d) {
  day = d.day || 1; dayT = d.dayT ?? .06; wasNight = isNight();
  if (d.story) storyReceive(d.story);
  warmStones = !!d.warm; warmMesh.visible = warmStones;
  discovered = new Set(d.disc || []);
  GOALS.forEach(g => { g.done = (d.goals || []).includes(g.id); }); renderGoals();
  Object.assign(SV, {level:d.SV.level, xp:d.SV.xp, points:d.SV.points, stats:{hp:0, stam:0, melee:0, speed:0, ...d.SV.stats}, tools:{...d.SV.tools}, water:d.SV.water, skin:d.SV.skin, bed:d.SV.bed, sid:d.SV.sid || 0, hints:new Set(d.SV.hints || []),
    ep:d.SV.ep || 0, known:new Set(d.SV.known || []), bowAmmo:d.SV.bowAmmo || 'arrow'});
  // Saves from before engrams: everything up to your level counts as learned.
  if (!d.SV.known) { engramList().filter(x => x.lvl <= SV.level).forEach(x => SV.known.add(x.id)); SV_RECIPES.filter(r => r.with).forEach(r => SV.known.add(r.id)); SV.ep = 3; }
  P.inv = {...P.inv, ...d.P.inv}; ensureInv();
  P.x = d.P.x; P.z = d.P.z; P.y = height(P.x, P.z); P.hunger = d.P.hunger;
  applyStats(); P.hp = Math.max(1, Math.min(P.maxHp, d.P.hp)); P.stam = P.maxStam;
  if (!equipWeapon(d.P.weapon)) equipWeapon('club');
  for (const c of d.comps || []) { if (!specOf(c.sp)) continue; const k = spawnCompanion(c.sp, P.x + rand(-3, 3), P.z + rand(-3, 3), {stage:c.stage, xp:c.xp, name:c.name, mode:c.mode, lvl:c.lvl}); k.imp = c.imp || 0; k.txp = c.txp || 0; if (typeof rescaleComp === 'function') rescaleComp(k, true); usedNames.add(c.name); }
  for (const [id, type, x, z, rot, hp, berries, ex] of d.st || []) if (PIECES[type]) addStructure({id, type, x, z, rot, hp, owner:'me', berries:berries || 0, ...(ex || {})}, SV.mine);
  if (d.fr && typeof frLoad === 'function') frLoad(d.fr);
  for (const [sp, x, z, lvl] of d.eggs || []) if (specOf(sp)) layEgg(sp, x, z, lvl);
  SV.breedLvl = d.breedLvl || {};
  for (const [sp, p] of d.nest || []) { addNestEgg(sp); nestEggs[nestEggs.length - 1].p = p; }
  SV.all = allStructures();
}
function svReset() {
  if (SV.riding) dismount(true); exitBuild();
  Object.assign(SV, {level:1, xp:0, points:0, stats:{hp:0, stam:0, melee:0, speed:0}, tools:{}, water:100, skin:0, bed:null, sid:0, saveT:20, hints:new Set(), ep:0, known:new Set(), bowAmmo:'arrow'});
  if (typeof frReset === 'function') frReset();
  SV.mine.slice().forEach(s => removeStructure(s, SV.mine)); SV.all = allStructures();
  SV.bags.forEach(b => scene.remove(b.m)); SV.bags = [];
  SV.eggs.forEach(g => scene.remove(g.m)); SV.eggs = []; SV.breedLvl = {}; SV.playT = 0;
  SV.shots.forEach(s => scene.remove(s.m)); SV.shots = [];
  ensureInv(); applyStats(); P.hp = P.maxHp; P.stam = P.maxStam;
}
const _svNewGame = newGame;
newGame = function () {
  _svNewGame(); svReset();
  if (SV.loadNext) { applySave(SV.loadNext); SV.loadNext = null; }
};
addEventListener('pagehide', svSave);

// ---------- HUD ----------
const _svUpdateHUD = updateHUD;
updateHUD = function () {
  _svUpdateHUD();
  $('stF').style.width = (P.stam / P.maxStam * 100) + '%';
  $('waF').style.width = SV.water + '%'; $('waT').textContent = Math.ceil(SV.water);
  const need = xpNeed(SV.level);
  $('lvT').textContent = 'Level ' + SV.level; $('xpF').style.width = (SV.xp / need * 100) + '%';
  $('ptT').textContent = SV.points ? `${SV.points} pt · K` : `${SV.xp}/${need}`;
  const inv = P.inv, slot = (c, l, v) => `<div class="slot"><i style="background:${c}"></i>${l} <b>${v}</b></div>`;
  $('inv').innerHTML = slot('#a0703d', 'Wood', inv.wood) + slot('#9a968a', 'Stone', inv.stone) + slot('#9cc95a', 'Fiber', inv.fiber) + slot('#55565e', 'Flint', inv.flint) + slot('#9c6b43', 'Hide', inv.hide) +
    slot('#e8304a', 'Berries', inv.berry) + slot('#c4544a', 'Raw meat', inv.meat) + slot('#8a4a22', 'Cooked', inv.cooked) + slot('#ffc94a', 'Eggs', P.carry.length + '/3') +
    (SV.tools.skin ? slot('#7cc8ff', 'Waterskin', SV.skin + '/3') : '');
  $('hotbar').innerHTML = HOTBAR.map(([w, name, has], i) => {
    const ammo = w === 'sling' ? P.inv.snooze : w === 'bow' ? P.inv.arrow : null;
    return `<div class="hslot ${P.weapon === w ? 'on' : ''} ${has() ? '' : 'lock'}"><kbd>${i + 1}</kbd><span>${has() ? name : '—'}</span>${ammo !== null && has() ? `<b>${ammo}</b>` : ''}</div>`;
  }).join('') + (SV.riding ? `<div class="hslot on ride"><kbd>R</kbd><span>Get off</span></div>` : '');
  if (!$('charP').hidden) renderChar();
  if (SV.build) renderBuild();
  document.querySelectorAll('#compList .comp').forEach((el, i) => {
    const c = companions[i]; if (!c) return;
    const em = el.querySelector('.nm em'); if (em && c.lvl > 1) em.textContent = `${c.spec.name} · Lv ${c.lvl}`;
    if (c.tamed && c.stage === 2) { const st = el.querySelector('.st'); if (st) st.textContent = st.textContent.replace('Adult', c.ridden ? 'Ridden' : 'Tamed'); }
    if (c.mate > 0) { const st = el.querySelector('.st'); if (st) st.textContent += ` · ♥ ${Math.floor(c.mate / MATE_TIME * 100)}%`; }
  });
};
const _svDrawMini = drawMini;
drawMini = function () {
  _svDrawMini();
  const W = mini.width, R = W / 2, sc = R / 70, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  const toS = (x, z) => { const dx = x - P.x, dz = z - P.z, sx = (dx * cy - dz * sy) * sc, sz = (dx * sy + dz * cy) * sc; return Math.hypot(sx, sz) > R - 6 ? null : [R + sx, R + sz]; };
  mctx.save(); mctx.beginPath(); mctx.arc(R, R, R, 0, 7); mctx.clip();
  for (const s of SV.all) { const p = toS(s.x, s.z); if (p) { mctx.fillStyle = SV.mine.includes(s) ? '#d8ad5b' : '#c9c2a8'; mctx.fillRect(p[0] - 2, p[1] - 2, 4, 4); } }
  for (const e of enemies) if (e.ko) { const p = toS(e.x, e.z); if (p) { mctx.beginPath(); mctx.arc(p[0], p[1], 4.5, 0, 7); mctx.strokeStyle = '#b58cff'; mctx.lineWidth = 2; mctx.stroke(); } }
  for (const b of SV.bags) { const p = toS(b.x, b.z); if (p) { mctx.beginPath(); mctx.arc(p[0], p[1], 4, 0, 7); mctx.fillStyle = '#8a5a33'; mctx.fill(); mctx.strokeStyle = '#fff'; mctx.stroke(); } }
  mctx.restore();
};

// ---------- small visuals ----------
// Hide Armor shows as a leather vest with shoulder pads (on you, and on friends who wear it).
function setArmor(pm, on) {
  const kind = on === 2 ? 2 : on ? 1 : 0;
  if (pm.vestKind === kind) return;
  if (pm.vest) { pm.hips.remove(pm.vest); pm.vest = null; }
  pm.vestKind = kind; if (!kind) return;
  const v = new THREE.Group(), body = toon(kind === 2 ? 0x9aa4b0 : 0x9c6b43), dark = toon(kind === 2 ? 0x5f6670 : 0x6e4426);
  part(new THREE.CylinderGeometry(.31, .36, .56, 16), body, v, 0, .5, 0, 1.06, 1, .9);
  for (const s of [-1, 1]) part(SG, dark, v, s * .38, .8, 0, kind === 2 ? .2 : .16, .12, .2);
  part(CYL, dark, v, 0, .24, 0, .37, .08, .32);
  pm.hips.add(v); pm.vest = v;
}
// A small pool of warm lights follows the nearest campfires and torches, so bases glow at night.
const baseLights = [];
function updateBaseLights() {
  const lit = SV.all.filter(s => s.type === 'fire' || s.type === 'torch')
    .map(s => [s, Math.hypot(s.x - P.x, s.z - P.z)]).filter(([, d]) => d < 70).sort((a, b) => a[1] - b[1]).slice(0, baseLights.length);
  const night = isNight() || dayT < .05;
  baseLights.forEach((l, i) => {
    const s = lit[i] && lit[i][0];
    if (!s) { l.intensity = 0; return; }
    const fireType = s.type === 'fire';
    l.position.set(s.x, s.mesh.position.y + (fireType ? 1 : 2.6), s.z);
    l.intensity = (night ? 1.8 : .35) * (fireType ? 1.2 : 1) * (1 + Math.sin(time * 11 + s.x) * .07 + Math.sin(time * 6.3 + s.z) * .05);
  });
}
// After closing a panel the mouse is free; the next click on the game only recaptures it.
addEventListener('mousedown', e => {
  if (SV.relock && state === 'play' && e.target === canvas && document.pointerLockElement !== canvas) {
    SV.relock = false; everLocked = true; lockPointer(); e.stopPropagation();
  }
}, true);
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement === canvas) SV.relock = false; });

// ---------- night raids (host only) ----------
// From day 2, raiding parties head for any explorer's base at night. Raiders walk to the base
// and break through whatever is in their way, switching to explorers who come close.
function baseCenters() {
  const groups = [SV.mine, ...SV.remote.values()].filter(l => l.length >= 4);
  return groups.map(l => ({x:l.reduce((a, s) => a + s.x, 0) / l.length, z:l.reduce((a, s) => a + s.z, 0) / l.length, mine:l === SV.mine}));
}
function updateRaids(dt) {
  if (!isHost() || !isNight() || day < 2) { SV.raidT = 25; return; }
  SV.raidT -= dt; if (SV.raidT > 0) return;
  SV.raidT = 55;
  const bases = baseCenters(); if (!bases.length || enemies.filter(e => e.raid).length >= 6) return;
  const base = bases[Math.floor(Math.random() * bases.length)], s = landSpot(36, 48, 1.5, base.x, base.z); if (!s) return;
  const n = 2 + (day >= 4 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    const e = spawnWild(day >= 3 && i === 0 ? 'thudhorn' : 'snapjaw', s.x + rand(-3, 3), s.z + rand(-3, 3), {night:true});
    if (e) e.raid = {x:base.x, z:base.z, radius:.4, state:'raid', raidPoint:true};
  }
  if (base.mine) { hint('raid'); toast('Raiders are heading for your base!', 'bad'); tone(196, 1.2, 'sawtooth', .06, 98); }
}
// ---------- inspect tag: what you're aiming at ----------
function updateInspect() {
  const el = $('dinoTag');
  if (state !== 'play' || SV.build) { el.hidden = true; return; }
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  let best = null, ba = .12;
  for (const e of enemies) {
    const c = new THREE.Vector3(e.x, e.y + e.D.top * e.spec.size * .5, e.z), to = c.sub(camera.position), d = to.length();
    if (d > 45) continue;
    const a = to.normalize().angleTo(dir) - Math.min(.1, e.radius / d);
    if (a < ba) { ba = a; best = e; }
  }
  if (!best) { el.hidden = true; return; }
  const info = TAME_INFO[best.key], tamable = info && isFinite(info.torpor) && !best.alpha;
  const line = best.ko ? `Asleep · tamed ${Math.floor((best.tame || 0) * 100)}% · feed it ${info.food === 'meat' ? 'meat' : 'berries'}`
    : tamable ? `Tamable · eats ${info.food === 'meat' ? 'meat' : 'berries'}${best.torpor > 0 ? ` · sleepy ${Math.min(99, Math.floor(best.torpor / info.torpor * 100))}%` : ''}` : best.alpha ? 'Alpha · untamable · drops metal' : 'Untamable';
  const html = `<strong class="${best.alpha ? 'alpha' : ''}">${best.spec.name} <em>Lv ${best.lvl || 1}</em></strong><span>${Math.ceil(best.hp)} / ${Math.ceil(best.maxHp)} health · ${best.spec.passive ? 'Peaceful' : best.spec.neutral ? 'Defensive' : 'Hostile'}</span><span class="${best.ko ? 'ko' : ''}">${line}</span>`;
  if (el.innerHTML !== html) el.innerHTML = html;
  el.hidden = false;
}

// ---------- per frame (called from update) ----------
function svUpdate(dt) {
  SV.all = allStructures();
  const playing = state === 'play' && P.alive;
  if (playing) {
    const sprinting = (keys.ShiftLeft || keys.ShiftRight) && (keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD);
    SV.water = Math.max(0, SV.water - dt * (.3 + (sprinting ? .25 : 0)));
    if (SV.water <= 0) { P.hp -= 1.5 * dt; P.lastHit = 0; if (P.hp <= 0) gameOver(); }
  }
  if (playing) {
    SV.playT = (SV.playT || 0) + dt; if (SV.playT > 4 && !(SV.tools.pick && SV.tools.hatchet)) hint('start');
    if (SV.water < 40) hint('water');
    if (P.inv.hide > 0) hint('hide');
    if (P.inv.flint > 0) hint('flint');
    if (SV.tools.sling) hint('sling');
    if (companions.some(c => c.tamed)) hint('tamed');
    if (dayT > NIGHT - .04 && dayT < NIGHT) hint('night');
  }
  setArmor(PM, SV.tools.marmor ? 2 : SV.tools.armor ? 1 : 0);
  updateBaseLights(); updateGardens(dt); updateBreeding(dt); updateRaids(dt); updateInspect();
  for (const g of SV.eggs) { g.m.position.y = height(g.x, g.z) + .5 + Math.sin(time * 2 + g.t) * .06; g.m.rotation.z = Math.sin(time * 3 + g.t) * .12; }
  updateRangedShots(dt);
  for (const s of SV.all) for (const [i, f] of s.mesh.userData.flames.entries()) { f.scale.set(1 + Math.sin(time * 12 + i + s.x) * .14, 1 + Math.sin(time * 9 + i * 2 + s.z) * .2, 1); f.rotation.y = time * (i + 1); }
  for (const b of SV.bags) b.m.rotation.y += dt;
  if (SV.build) updateGhost();
  if (isHost()) { SV.spawnT -= dt; if (SV.spawnT <= 0) { SV.spawnT = 12; if (enemies.filter(e => e.key === 'shellback').length < 3) spawnWild('shellback'); } }
  if (playing && !curInt && !SV.riding && !SV.build && SV.tools.saddle) {
    const c = nearestRideable(3.5);
    if (c) { const pr = $('prompt'); pr.hidden = false; pr.innerHTML = `<kbd>R</kbd>Ride ${c.name}`; }
  }
  if (SV.build) $('prompt').hidden = true;
  SV.saveT -= dt; if (SV.saveT <= 0) { SV.saveT = 20; svSave(); }
}

// ---------- keys (called from the main keydown handler while playing) ----------
function svKey(code) {
  if (SV.build) {
    if (code === 'KeyV' || code === 'Escape') { exitBuild(); return true; }
    const pk = PKEYS.indexOf(code === 'Minus' ? '-' : (code.match(/^Digit(\d)$/) || [])[1]);
    if (pk >= 0) { selectPiece(pk); return true; }
    if (code === 'KeyQ') { SV.build.rot = (SV.build.rot + 1) % 8; return true; }
    if (code === 'KeyX') { demolish(); return true; }
  }
  switch (code) {
    case 'KeyC': togglePanel('craft'); return true;
    case 'KeyK': togglePanel('charP'); return true;
    case 'KeyB': $('craft').hidden = true; $('charP').hidden = true; return false;
    case 'KeyV': if (SV.riding) { toast('Get off your dino to build.'); return true; } closePanels(); if (SV.build) exitBuild(); else enterBuild(); return true;
    case 'KeyR': toggleRide(); return true;
    case 'KeyQ': drinkSkin(); return true;
    case 'Escape': if (!$('craft').hidden || !$('charP').hidden) { closePanels(); return true; } return false;
  }
  const m = code.match(/^Digit(\d)$/) || (code === 'Minus' ? [0, '11'] : code === 'Equal' ? [0, '12'] : null);
  if (m) {
    let n = +m[1]; if (code === 'Digit0') n = 10;
    if (!$('craft').hidden) { craftKnown(n - 1); return true; }
    if (!$('charP').hidden) { spendPoint(n - 1); return true; }
    if (n <= 4) equipSlot(n - 1);
    return true;
  }
  return false;
}

// ---------- page setup ----------
(function svInit() {
  // HUD pieces
  $('stats').insertAdjacentHTML('beforeend', '<div class="bar">Water<div class="track"><i id="waF"></i></div><b id="waT">100</b></div><div class="lvlrow"><b id="lvT">Level 1</b><div class="track"><i id="xpF"></i></div><span id="ptT"></span></div>');
  $('hud').insertAdjacentHTML('beforeend', `<div id="hotbar"></div><div id="dinoTag" hidden></div>
    <div id="charP" class="panel" hidden><h3>Your explorer <small>K to close · click or press a number</small></h3><div id="charBody"></div></div>
    <div id="buildP" class="panel" hidden><h3>Build <small>Click place · Q rotate · X take down · V exit</small></h3><div id="buildList"></div><p id="buildDesc"></p><p id="buildWhy"></p></div>`);
  $('craft').querySelector('h3').innerHTML = 'Crafting <small>C to close · click or press a number</small>';
  $('recList').addEventListener('click', e => { const l = e.target.closest('[data-learn]'); if (l) { learnEngram(l.dataset.learn); return; } const b = e.target.closest('[data-i]'); if (b) craft(+b.dataset.i); });
  $('charBody').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) spendPoint(+b.dataset.i); });
  // death screen
  $('againBtn').insertAdjacentHTML('beforebegin', '<button class="eggbtn wide" id="respawnBtn">Wake up at camp</button>');
  $('againBtn').textContent = 'Start over as a new explorer';
  $('respawnBtn').onclick = svRespawn;
  // pause menu
  $('resumeBtn').insertAdjacentHTML('afterend', '<div class="pausebtns"><button class="menubtn" id="saveBtn">Save game</button><button class="menubtn" id="quitBtn">Save &amp; quit to menu</button><button class="menubtn" id="muteBtn">Sound: on</button></div>');
  $('saveBtn').onclick = pauseSave; $('quitBtn').onclick = pauseQuit; $('muteBtn').onclick = () => setMute(!muted);
  // title controls
  document.querySelector('#title .controls').insertAdjacentHTML('beforeend', '<div><kbd>1–4</kbd> Weapons</div><div><kbd>K</kbd> Level up</div><div><kbd>V</kbd> Build</div><div><kbd>R</kbd> Ride</div><div><kbd>Q</kbd> Drink / rotate</div>');
  // continue a saved solo game
  const startBtn = $('startBtn');
  if (svLoadData()) {
    startBtn.textContent = 'Continue solo';
    startBtn.insertAdjacentHTML('afterend', '<button class="eggbtn wide" id="newSoloBtn" data-lobby>New solo game</button>');
    const fresh = $('newSoloBtn');
    fresh.onclick = () => {
      if (!fresh.dataset.sure) { fresh.dataset.sure = '1'; fresh.textContent = 'Click again to erase your save'; return; }
      try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
      enterExpedition('solo');
    };
  }
  startBtn.onclick = () => { SV.loadNext = svLoadData(); enterExpedition('solo'); };
  for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffa24a, 0, 18, 2); scene.add(l); baseLights.push(l); }
  ensureInv(); applyStats();
})();
