// All transports deliver a string here. Parse once and keep the decoded object
// through the presence, rematch, matchmaking and role-specific validation gates.
function handleLanMessage(raw) {
  if (typeof raw !== 'string' || raw.length > 8192) return;
  let message;
  try { message = JSON.parse(raw); } catch { return; }
  if (message?.type === 'room-removed' && raw.length < 8192 && isLanGuestActive() && message.room === lanRoomCode) {
    const reason = 'The host removed you from this room.';
    if (onlineSession?.multiplayerEstablished) endMultiplayerSession(reason);
    else {
      closeLanConnection(false);
      onlineGameBlocked = paused = true;
      setMenusVisible(true);
      setLanStatus(reason);
    }
    return;
  }
  if (multiplayerDisconnect || !message || typeof message !== 'object') return;
  if (onlineSession && Array.isArray(message)) {
    message = decodeOnlineWire(message);
    if (!message) return;
    // Retain the old expanded-size guard for unusual payloads. Normal small
    // tuples have bounded field names and need no intermediate JSON string.
    if (raw.length > 2048 || message.hazards?.length > 16) {
      try { if (JSON.stringify(message).length > 8192) return; } catch { return; }
    }
  }
  if (onlineSession && message.type === 'net-format') return receiveOnlineWireHello(message);
  if (message.type === 'presence') return receiveMultiplayerPresence(message);
  if (!acceptMultiplayerPresence(message)) return;
  if (message.type === 'rematch') return receiveMultiplayerRematch(message);
  if (onlineSession && !acceptMultiplayerRound(message)) return;
  if (message.type === 'match-setup') return receiveOnlineMatchSetup(message);
  // A remote retry is never consent from the host to restart the round.
  if (message.type === 'action' && (onlineSession && message.action === 'retry' || onlineMatchFlowBlocksPlay())) return;
  if (!lanRoomCode || message.v !== LAN_SIGNAL_VERSION || message.room !== lanRoomCode) return;
  if (!['input', 'state', 'action', 'selection', 'rules'].includes(message.type) || !compatibleGameplay(message)) return;

  // Only a newly accepted packet can refresh liveness or finish a recovery.
  if (lanRole === 'host') {
    const previous = lanLastInputSeq;
    handleLanHostMessage(message);
    if (message.type === 'input' && lanLastInputSeq > previous) noteMultiplayerTraffic();
  } else if (lanRole === 'guest') {
    const previous = lanLastStateSeq;
    const needsState = onlineMatchFlow?.configured && !onlineHasState;
    handleLanGuestMessage(message);
    if (message.type !== 'state' || lanLastStateSeq <= previous) return;
    finishPresenceSnapshot(message);
    finishMultiplayerRematchSnapshot();
    noteMultiplayerTraffic();
    if (needsState && onlineHasState && onlineMatchFlow)
      sendOnlineMatchSetup('initialized', {configuration: onlineMatchFlow.configuration});
  }
}

function handleLanHostMessage(message) {
  if (message.type === "selection") {
    receivePaddleSelection(message);
    return;
  }
  if (message.type === "input") {
    if (!validLanInput(message) || message.seq <= lanLastInputSeq) return;
    lanLastInputSeq = message.seq;
    const axis = clamp(message.axis, -1, 1);
    const targetY = message.targetY == null ? null : clamp(message.targetY,
      visiblePlayfieldBounds().top, visiblePlayfieldBounds().bottom - PADDLE_H);
    lanRemoteInput = {axis, targetY, lastAt: performance.now()};
  } else if (message.type === "action" && LAN_ALLOWED_ACTIONS.has(message.action)) {
    const now = performance.now();
    if (now - lanLastActionAt < 150) return;
    lanLastActionAt = now;
    if (message.action === "serve") serveOrContinue();
    if (message.action === "pause") togglePause();
    if (message.action === "retry") retryLevel();
  }
}

function handleLanGuestMessage(message) {
  if (message.type === "rules") {
    receiveMatchRules(message.rules);
    return;
  }
  if (message.type !== "state" || !Number.isSafeInteger(message.seq) || message.seq <= lanLastStateSeq) return;
  if (!validLanSnapshot(message) || !validMatchRuleState(message.rules) || !validMatchScores(message)) return;
  if (message.royal !== undefined && !validRoyalState(message.royal)) return;
  if (message.selection !== undefined && !validSelectionState(message.selection)) return;
  if (message.selection && message.selection.arena < TOTAL_LEVELS && (message.activeCampaign !== Math.floor(message
      .selection.arena / 6) || message.levelIndex !== message.selection.arena % 6)) return;
  if (message.tick !== undefined && (!Number.isSafeInteger(message.tick) || message.tick < 0 || message.tick <
      guestSnapshotTick)) return;
  if (message.tick !== undefined) guestSnapshotTick = message.tick;
  const hadScoreSnapshot = lanLastStateSeq >= 0 && !gameOver;
  const previousLeftScore = left.score, previousRightScore = right.score;
  lanLastStateSeq = message.seq;
  applyMatchRuleState(message.rules);
  applyLanHostState(message);
  if (hadScoreSnapshot && mode === 2 && !onlineGameBlocked)
    playGuestMultiplayerScoreCue(previousLeftScore, previousRightScore);
}
