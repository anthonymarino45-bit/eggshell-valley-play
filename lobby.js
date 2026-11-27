'use strict';

async function enterExpedition(mode) {
  if (enterExpedition.busy) return;
  const feedback = $('lobbyFeedback');
  const name = $('nameIn').value.trim();
  setMyName(name);
  if (mode === 'solo') {
    ROOM = ''; history.replaceState(null, '', location.pathname);
    newGame(); start(); storyBegin(); return;
  }
  let code = $('joinCode').value.trim().toUpperCase();
  if (mode === 'join' && !/^[A-Z2-9]{6}$/.test(code)) {
    feedback.textContent = 'Enter the six-character code your friend shared.'; $('joinCode').focus(); return;
  }
  enterExpedition.busy = true;
  document.querySelectorAll('[data-lobby]').forEach(b => b.disabled = true);
  feedback.textContent = mode === 'host' ? 'Preparing your expedition…' : 'Finding your friends…';
  try {
    const response = await fetch(mode === 'host' ? '/api/rooms' : '/api/rooms/' + code, {method:mode === 'host' ? 'POST' : 'GET'});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to open that expedition.');
    ROOM = result.code;
    // Start fresh locally before connecting; welcome then adopts the host's world.
    newGame();
    await netConnect();
    history.replaceState(null, '', '?room=' + ROOM);
    start(); storyBegin();
    feedback.textContent = '';
  } catch (error) {
    feedback.textContent = error.message || 'The server is unavailable. You can still play solo.';
    setNetStatus('Unable to join');
  } finally {
    enterExpedition.busy = false;
    document.querySelectorAll('[data-lobby]').forEach(b => b.disabled = false);
  }
}

async function copyInvitation(withCode) {
  const link = location.origin + location.pathname + '?room=' + ROOM;
  const value = withCode ? `Join my Eggshell Valley expedition! ${link} — Join code: ${ROOM}` : ROOM;
  try { await navigator.clipboard.writeText(value); toast(withCode ? 'Invite link and code copied!' : 'Join code copied!', 'good'); }
  catch { $('inviteText').value = value; $('inviteText').hidden = false; $('inviteText').focus(); $('inviteText').select(); toast('Select and copy your invitation below.'); }
}

function setupLobby() {
  $('startBtn').onclick = () => enterExpedition('solo');
  $('hostBtn').onclick = () => enterExpedition('host');
  $('joinBtn').onclick = () => enterExpedition('join');
  $('copyInvite').onclick = () => copyInvitation(true);
  $('copyCode').onclick = () => copyInvitation(false);
  $('joinCode').value = ROOM;
  $('nameIn').value = myName;
  $('joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0,6); });
  $('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopPropagation(); enterExpedition('join'); } });
  // GitHub Pages serves files only, with no multiplayer server, so offer solo play there.
  if (/\.github\.io$/.test(location.hostname)) {
    ['hostBtn', 'joinBtn', 'joinCode', 'copyInvite', 'copyCode'].forEach(id => { const el = $(id); if (el) el.disabled = true; });
    $('lobbyFeedback').textContent = 'This link is for solo play. Co-op (Host / Join) needs the full multiplayer site.';
    setNetStatus('Solo play');
    return;
  }
  if (ROOM) {
    $('lobbyFeedback').textContent = 'You have an invitation. Enter your name and choose Join expedition.';
    $('joinCode').focus();
  }
  setNetStatus('Choose solo or invite friends');
}
