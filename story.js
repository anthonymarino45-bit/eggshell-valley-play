'use strict';

// The Last Nursery: cooperative campaign state belongs to the current room host.
const STORY_VERSION = 1;
let story = {version:STORY_VERSION, radio:false, hatched:false, beacons:[], boss:false, complete:false};
const landmarks = [];
let radioStation, sanctuary, storyPulse = 0, repairPending = null, dialoguePages = [], dialogueIndex = 0;
const BEACONS = [
  {id:'fern', name:'Fernlight Beacon', x:-48, z:-32, color:0x92edb1, egg:'dumpling', log:'Mira’s field log · The keepers', text:'The old keepers never trapped a dinosaur. They raised one beside each beacon. The valley answered their friendship with light.'},
  {id:'tide', name:'Tideglass Beacon', x:57, z:-22, color:0x76d9ff, egg:'sail', log:'Mira’s field log · The storm', text:'The storm did not strand us by accident. Something beneath the nursery called for help. Its light went out when the last keeper left.'},
  {id:'sun', name:'Sunpetal Beacon', x:12, z:70, color:0xffcb70, egg:'flap', log:'Mira’s field log · The guardian', text:'Grimtooth was once the nursery’s guardian. Without the beacons, fear turned it wild. Restore the light, face the guardian, then wake the Heartseed.'},
];
const CHAPTERS = [
  ['A voice in the static', 'Talk to Mira at the camp radio.'],
  ['Small beginnings', 'Find a glowing egg. Bring it to the camp nest and hatch a friend.'],
  ['Lights across the valley', 'Restore the three beacons. Each needs 4 wood and 2 stone.'],
  ['The guardian wakes', 'Return to Mira at the radio and prepare for Grimtooth.'],
  ['The last nursery', 'Touch the Heartseed beside camp to reopen the sanctuary.'],
  ['A new beginning', 'The sanctuary is awake. Keep exploring and collect all 11 species.'],
];
function storyStage() {
  if (story.complete) return 5;
  if (story.boss && story.beacons.length === 3) return 4;
  if (story.beacons.length === 3) return 3;
  if (story.hatched) return 2;
  return story.radio ? 1 : 0;
}
function resetStory() {
  story = {version:STORY_VERSION, radio:false, hatched:false, beacons:[], boss:false, complete:false};
  storyPulse = 0; repairPending = null; closeStoryPanel(false); refreshStory();
}
function storySnapshot() { return {...story, beacons:[...story.beacons]}; }
function storyReceive(value) {
  if (!value || value.version !== STORY_VERSION || !Array.isArray(value.beacons)) return;
  const previous = storyStage(), count = story.beacons.length;
  story = {version:STORY_VERSION, radio:!!value.radio, hatched:!!value.hatched, beacons:[...new Set(value.beacons.filter(id => BEACONS.some(b => b.id === id)))], boss:!!value.boss, complete:!!value.complete, assault:!!value.assault};
  refreshStory();
  if (state === 'play' && (storyStage() > previous || story.beacons.length > count)) {
    toast('Expedition updated: ' + CHAPTERS[storyStage()][0], 'good'); SFX.dawn();
  }
}
function storyEvent(event, data) {
  if (net.on && !isHost()) netSend({t:'storyEvent', to:'host', event, data});
  else storyApplyEvent(event, data);
}
function storyApplyEvent(event, data) {
  let accepted = true;
  if (event === 'radio') story.radio = true;
  if (event === 'hatch') { story.radio = true; story.hatched = true; }
  if (event === 'beacon') {
    accepted = story.hatched && BEACONS.some(b => b.id === data) && !story.beacons.includes(data);
    if (accepted) story.beacons.push(data);
  }
  if (event === 'assault' && story.beacons.length === 3 && !story.boss && (!story.assault || !bossAlive)) {
    story.assault = true; dayT = Math.max(dayT, NIGHT + .015); wasNight = true;
    if (!bossAlive) {
      const at = nearestStoryLand(18, 24);
      spawnWild('grimtooth', at.x, at.z, {night:true});
    }
    toast('The beacons are calling. Grimtooth approaches the nursery!', 'bad');
  }
  if (event === 'boss') story.boss = true;
  if (event === 'finish' && story.boss && story.beacons.length === 3) story.complete = true;
  refreshStory();
  if (net.on) netSend({t:'storyState', story:storySnapshot()});
  return accepted;
}
function storyGoal(id) { if (id === 'hatch') storyEvent('hatch'); if (id === 'boss') storyEvent('boss'); }
function storyBegin() {
  refreshStory();
  toast(storyStage() === 0 ? 'Your airship is gone. A radio crackles beside the campfire. Mira needs your help.' : CHAPTERS[storyStage()][1], 'good');
}
function nearestStoryLand(x,z) {
  for (let r=0;r<35;r+=2) for (let i=0;i<16;i++) {
    const a=i/16*Math.PI*2, px=x+Math.cos(a)*r, pz=z+Math.sin(a)*r;
    if (height(px,pz) > .8 && !nodes.some(n=>Math.hypot(n.x-px,n.z-pz)<n.r+2.8)) return {x:px,z:pz};
  }
  return {x:8,z:8};
}
function makeStoryWorld() {
  const brass = toon(0xd8ad5b), dark = toon(0x4b655e), stone = toon(0xa3a6ad), bark = toon(0x79563c);
  // Mira's little field radio and antenna.
  const radio = new THREE.Group(); const rp = nearestStoryLand(-5,5);
  radio.position.set(rp.x,height(rp.x,rp.z),rp.z); scene.add(radio);
  part(CYL,bark,radio,0,.4,0,.75,.8,.75);
  part(BOX,dark,radio,0,1,0,1.0,.7,.55);
  part(BOX,brass,radio,-.2,1,.3,.35,.35,.04);
  const glow = new THREE.MeshBasicMaterial({color:0x93f7bc});
  part(SG,glow,radio,.28,1.06,.3,.1);
  const antenna = part(CYL,brass,radio,.35,1.9,0,.025,1.6,.025); antenna.rotation.z=-.12;
  radioStation = {...rp, g:radio, name:'Mira’s camp radio'};
  for (const b of BEACONS) {
    const pos = nearestStoryLand(b.x,b.z); const g = new THREE.Group();
    g.position.set(pos.x,height(pos.x,pos.z),pos.z); scene.add(g);
    part(CYL,stone,g,0,.25,0,1.6,.5,1.6);
    part(CYL,dark,g,0,1.4,0,.62,2.3,.62);
    for(const s of [-1,1]) { const arch = part(BOX,brass,g,s*.8,2,0,.25,2,.28); arch.rotation.z=-s*.15; }
    const material = new THREE.MeshBasicMaterial({color:0x51696a});
    const crystal = part(OCT,material,g,0,2.9,0,.6,.95,.6);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(.13,.4,30,8),new THREE.MeshBasicMaterial({color:b.color,transparent:true,opacity:.2,depthWrite:false}));
    beam.position.y=18;g.add(beam);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.1,.055,6,40),new THREE.MeshBasicMaterial({color:b.color}));
    ring.position.y=2.9;g.add(ring);
    landmarks.push({...b,...pos,g,crystal,beam,ring,material});
  }
  const sp = nearestStoryLand(7,-6), g = new THREE.Group();g.position.set(sp.x,height(sp.x,sp.z),sp.z);scene.add(g);
  part(CYL,stone,g,0,.25,0,1.5,.5,1.5);
  const heart = part(OCT,new THREE.MeshBasicMaterial({color:0x687f75}),g,0,1.6,0,.8,1.2,.8);
  for(let i=0;i<5;i++){const a=i/5*Math.PI*2;const leaf=part(SG,toon(0x84b982),g,Math.cos(a)*1.0,.75,Math.sin(a)*1.0,.3,.65,.2);leaf.rotation.z=Math.sin(a)*.7;leaf.rotation.x=Math.cos(a)*.7;}
  sanctuary = {...sp,g,heart,name:'The Heartseed'};
  // Remains of the explorer's airship: a broken basket, mast and fallen sail.
  const wreck = new THREE.Group(), wp = nearestStoryLand(15, 9);
  wreck.position.set(wp.x,height(wp.x,wp.z),wp.z);wreck.rotation.y=.7;scene.add(wreck);
  part(BOX,bark,wreck,0,.28,0,3.8,.4,1.9);
  for(const s of [-1,1]){const rail=part(BOX,bark,wreck,s*1.8,.65,0,.18,.9,2);rail.rotation.z=-s*.2;}
  const mast=part(CYL,brass,wreck,0,.75,-.3,.06,4,.06);mast.rotation.z=1.1;
  const sail=part(BOX,toon(0xd8a76f),wreck,1.7,.6,-.25,1.8,.06,1.7);sail.rotation.z=.18;
  refreshStory();
}
function refreshStory() {
  const chapter = storyStage(), el=$('storyTitle');
  if(el) {el.textContent=CHAPTERS[chapter][0]; $('storyObjective').textContent=CHAPTERS[chapter][1]; $('storyChapter').textContent=story.complete?'Sanctuary restored':`Chapter ${chapter+1} / 5`; $('beaconCount').textContent=`${story.beacons.length}/3 beacons restored · J for journal`;
    const target=chapter===0||chapter===3?radioStation:chapter===2?landmarks.filter(b=>!story.beacons.includes(b.id)).sort((a,b)=>Math.hypot(a.x-P.x,a.z-P.z)-Math.hypot(b.x-P.x,b.z-P.z))[0]:chapter===4?sanctuary:null;
    if($('storyDistance'))$('storyDistance').textContent=target&&Number.isFinite(P.x)?`${target.name} · ${Math.round(Math.hypot(target.x-P.x,target.z-P.z))} m`:chapter===1?'Glowing beams mark dinosaur eggs.':story.complete?'Your adventure continues.':'';
  }
  for(const b of landmarks) {const active=story.beacons.includes(b.id);b.material.color.setHex(active?b.color:0x51696a);b.beam.material.opacity=active?.45:.12;b.ring.material.color.setHex(active?b.color:0x70827b);}
  if(sanctuary) sanctuary.heart.material.color.setHex(story.complete?0xffdf83:storyStage()===4?0xa2f4c2:0x687f75);
}
function updateStory(dt) {
  for(const b of landmarks) {b.crystal.rotation.y=time*.55;b.crystal.position.y=2.9+Math.sin(time*1.4+b.x)*.12;b.ring.rotation.y=time*.4;}
  if(sanctuary) sanctuary.heart.rotation.y=time*.3;
  storyPulse-=dt;if(storyPulse<=0){storyPulse=.5;refreshStory();}
}
function storyInteraction() {
  if(!radioStation)return null;
  if(Math.hypot(P.x-radioStation.x,P.z-radioStation.z)<2.8) return {kind:'story', target:'radio',label:'Talk to Mira on the radio'};
  for(const b of landmarks) if(Math.hypot(P.x-b.x,P.z-b.z)<3) return {kind:'story',target:b.id,label:story.beacons.includes(b.id)?`Read ${b.name} log`:`Restore ${b.name} · 4 wood, 2 stone`};
  if(Math.hypot(P.x-sanctuary.x,P.z-sanctuary.z)<3) return {kind:'story',target:'heart',label:storyStage()===4?'Awaken the Heartseed':'Examine the Heartseed'};
  return null;
}
function storyInteract(target) {
  if(target==='radio') {
    const stage=storyStage(); storyEvent('radio');
    if(stage===0) openDialogue('Mira · field researcher',[
      'You made it! I saw your airship fall beyond the ridge. I’m Mira. My leg is hurt, but this old radio still works.',
      'This island is the Last Nursery, a refuge built for dinosaurs. The storm broke its three beacons, and something frightened the guardian.',
      'Start small: find an egg beneath a glowing beam. Bring it to the nest by our fire. A dinosaur raised with kindness will stand beside you.',
    ]);
    else if(stage===3&&!story.boss) {storyEvent('assault');openDialogue('Mira · the guardian wakes',[
      'All three beacons are singing! The Heartseed is trying to wake. But Grimtooth still guards the old nursery.',
      'Make a spear, cook your food, and keep your pack close. You must face the guardian together. If you fall, try again — our restored beacons will remain lit.',
    ]);}
    else openDialogue('Mira · expedition update',[CHAPTERS[stage][1],stage===2?'The green, blue, and gold diamonds on your map mark the beacons. Gather wood and stone before heading out.':'Check your journal with J whenever you need a reminder. We will get this nursery growing again.']);
    return;
  }
  if(target==='heart') {
    if(storyStage()===4) {storyEvent('finish');openDialogue('The Last Nursery · a new beginning',[
      'The Heartseed unfolds in a warm shower of gold. From ridge to shoreline, the beacons answer. The storm finally lets go of the island.',
      'Mira: “You didn’t just find a way to survive. You gave every little dinosaur here a home. You are the nursery’s new keepers.”',
      'Campaign complete. Your expedition continues: hatch every species, grow your pack, and welcome friends to the valley.',
    ]);P.hp=P.maxHp;P.hunger=100;burst(sanctuary.x,height(sanctuary.x,sanctuary.z)+3,sanctuary.z,0xffdf83,40,5,.2,2);}
    else openDialogue('The sleeping Heartseed',[story.complete?'The nursery hums softly. A safe home, tended by you and your dinosaur friends.':'An ancient seed rests inside the stone petals. Three beacons must shine and the guardian must be calmed before it can awaken.']);
    return;
  }
  const b=landmarks.find(x=>x.id===target);if(!b)return;
  if(story.beacons.includes(b.id)) {openDialogue(b.log,[b.text]);return;}
  if(!story.hatched){openDialogue('Mira · a friend comes first',['The beacons need a keeper with a dinosaur companion. Hatch your first egg at the camp nest, then come back.']);return;}
  if(P.inv.wood<4||P.inv.stone<2){toast('Repair supplies needed: 4 wood and 2 stone. Chop trees and break rocks nearby.','bad');return;}
  if(net.on&&!isHost()) {
    if(repairPending)return;
    repairPending=b.id;netSend({t:'storyEvent',to:'host',event:'beacon',data:b.id});
    toast('Repairing the beacon…');
    setTimeout(()=>{if(repairPending===b.id){repairPending=null;toast('The repair did not confirm. Try again.','bad');}},6000);
  } else finishBeaconRepair(b.id,storyApplyEvent('beacon',b.id));
}
function finishBeaconRepair(id,accepted) {
  repairPending=null;const b=landmarks.find(x=>x.id===id);if(!b)return;
  if(!accepted){toast('A friend already restored that beacon. Your supplies were kept.');return;}
  P.inv.wood-=4;P.inv.stone-=2;
  // Reward stays with the explorer who supplied the repair materials.
  addNestEgg(b.egg);toast('Beacon repaired! Mira placed a reward egg in your nest.', 'good');SFX.craft();
  burst(b.x,height(b.x,b.z)+3,b.z,b.color,20,4,.15,1.5);
  openDialogue(b.log,[b.text,`A ${SPECIES[b.egg].name} egg is warming in your camp nest. ${story.beacons.length===3?'Return to Mira. The guardian is listening.':'Find the other beacons to learn the rest of the story.'}`]);
}
function openDialogue(title,pages) {
  dialoguePages=pages;dialogueIndex=0;
  $('storySpeaker').textContent=title;$('storyPanel').hidden=false;state='dialogue';
  for(const k in keys)keys[k]=false;
  try{document.exitPointerLock();}catch{}
  paintDialogue();
}
function paintDialogue() {$('storyText').textContent=dialoguePages[dialogueIndex];$('storyPage').textContent=`${dialogueIndex+1} / ${dialoguePages.length}`;$('storyNext').textContent=dialogueIndex===dialoguePages.length-1?'Back to the valley':'Continue';}
function nextDialogue(){if(dialogueIndex+1<dialoguePages.length){dialogueIndex++;paintDialogue();}else closeStoryPanel(true);}
function closeStoryPanel(resume){const el=$('storyPanel');if(el)el.hidden=true;if(resume&&state==='dialogue'){state='play';lockPointer();canvas.focus();}}
function openJournal(){
  const pages=[`Our expedition: ${CHAPTERS[storyStage()][1]}`,
    'After an airship crash, you and researcher Mira discovered the Last Nursery. Raise companions, restore its beacons, and wake its sleeping Heartseed.'];
  for(const b of BEACONS)pages.push(story.beacons.includes(b.id)?`${b.log}: ${b.text}`:`${b.name}: undiscovered field log. Restore this beacon to recover it.`);
  pages.push(story.complete?'The sanctuary is awake. You are its new keepers.':'Mira’s advice: a grown pack and a Stone Spear will help you face Grimtooth. Cook food at the campfire before the fight.');
  openDialogue('Expedition journal · The Last Nursery',pages);
}
