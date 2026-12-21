function setTouchInputActive() {
  if (!touchInputActive) {
    touchInputActive = true;
    updateControlHint();
  }
}

function canvasPointFromClient(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = W / Math.max(1, rect.width);
  const scaleY = H / Math.max(1, rect.height);
  return {
    x: clamp((clientX - rect.left) * scaleX, 0, W),
    y: clamp((clientY - rect.top) * scaleY, 0, H)
  };
}

function sideForTouchPoint(point) {
  if (isLanGuestActive()) {
    return "right";
  }
  if (isLanHostActive()) {
    return "left";
  }
  if (mode === 2) {
    return point.x >= W / 2 ? "right" : "left";
  }
  return "left";
}

function paddleForTouchSide(side) {
  return side === "right" ? right : left;
}

// A guest owns the right paddle but uses this device's primary preference.
// Only two people sharing one screen need a separate P2 setting.
function tapToMoveEnabled(side) {
  return playerPreference(side === 'right' && mode === 2 && !royalOnlineMode() ? 'tapToMoveP2' : 'tapToMove');
}

const TAP_SLOP_PX = 16;
const TAP_STEP = 3 * PADDLE_SPEED; // 20 ticks at 60 Hz to cross the full 416-unit range.
const tapGlides = new Set();

function stopTapGlide(side) {
  if (tapGlides.delete(side)) touchPaddleTargets[side] = null;
}

function cancelPointerMoves() {
  cancelMouseDrag();
  for (const side of tapGlides) stopTapGlide(side);
  for (const touch of activeTouchPointers.values()) touch.canTapMove = false;
}

function canTapMoveNow() {
  return !paused && !hasResumeCountdown() && !creditsActive && !bossIntroActive &&
    !gameOver && !levelCleared && !campaignCleared && !customPreviewActive &&
    (!waitingForServe || pointServeCountdownActive()) && (mode !== 2 || !onlineGameBlocked) &&
    !document.body.classList.contains('title-active') && !royalInputModal() &&
    !galleryKind && byId('matchMenu').hidden;
}

// Keep one destination per paddle after release. Use the normal local/guest
// input path so the host still enforces the same limit as slide controls.
function prepareTapGlides(pads, networked) {
  const bounds = visiblePlayfieldBounds();
  for (const side of tapGlides) {
    const primary = networked || side === 'left';
    const arrows = side === 'right' || mode !== 2 || networked;
    if ((primary && (keys.has('w') || keys.has('W') || keys.has('s') || keys.has('S'))) ||
        (arrows && (keys.has('ArrowUp') || keys.has('ArrowDown'))) ||
        gamepadVertical(pads[primary ? 0 : 1])) {
      stopTapGlide(side);
      continue;
    }
    const goal = clamp(touchPaddleTargets[side], bounds.top, bounds.bottom - PADDLE_H);
    touchPaddleTargets[side] = goal;
    // Wait for the host to catch up to prediction before releasing a guest's input.
    const actual = networked && side === 'right' ? guestSnapshots[guestSnapshots.length - 1]?.view.right.y : null;
    if (paddleForTouchSide(side).y === goal && (actual == null || Math.abs(actual - goal) < 0.01))
      stopTapGlide(side);
  }
}

function touchTravelDistance(touch) {
  return Math.hypot((touch.endClientX ?? touch.startClientX) - touch.startClientX, (touch.endClientY ?? touch
    .startClientY) - touch.startClientY);
}

function beginTwoFingerTapCandidate() {
  if (activeTouchPointers.size > 2) {
    if (twoFingerTapCandidate) twoFingerTapCandidate.valid = false;
    return;
  }
  if (activeTouchPointers.size !== 2) return;
  const touches = Array.from(activeTouchPointers.entries());
  // Two local players can tap opposite halves at the same time. A two-finger
  // gesture on one half still pauses, and pause/resume stays unchanged for Slide.
  const first = touches[0][1], second = touches[1][1];
  if (first.side !== second.side && (first.canTapMove || second.canTapMove)) {
    twoFingerTapCandidate = null;
    return;
  }
  const startGap = Math.abs(touches[0][1].startTime - touches[1][1].startTime);
  const bothStationary = touches.every(([, touch]) => touchTravelDistance(touch) <= TWO_FINGER_TAP_MAX_MOVEMENT_PX);
  if (startGap > TWO_FINGER_TAP_MAX_START_GAP_MS || !bothStationary) {
    twoFingerTapCandidate = null;
    return;
  }
  twoFingerTapCandidate = {
    startedAt: Math.max(touches[0][1].startTime, touches[1][1].startTime),
    valid: true,
    released: new Set,
    pointers: new Map(touches.map(([pointerId, touch]) => [pointerId, {
      startClientX: touch.startClientX,
      startClientY: touch.startClientY,
      endClientX: touch.endClientX,
      endClientY: touch.endClientY
    }]))
  };
}

function updateTwoFingerTapCandidate(pointerId, clientX, clientY) {
  if (!twoFingerTapCandidate || !twoFingerTapCandidate.pointers.has(pointerId)) return;
  const pointer = twoFingerTapCandidate.pointers.get(pointerId);
  pointer.endClientX = clientX;
  pointer.endClientY = clientY;
  const distance = Math.hypot(clientX - pointer.startClientX, clientY - pointer.startClientY);
  if (distance > TWO_FINGER_TAP_MAX_MOVEMENT_PX) {
    twoFingerTapCandidate.valid = false;
  }
}

function finishTwoFingerTapPointer(pointerId, clientX, clientY) {
  if (!twoFingerTapCandidate || !twoFingerTapCandidate.pointers.has(pointerId)) return false;
  updateTwoFingerTapCandidate(pointerId, clientX, clientY);
  twoFingerTapCandidate.released.add(pointerId);
  if (twoFingerTapCandidate.released.size === twoFingerTapCandidate.pointers.size) {
    const now = performance.now();
    const shouldToggle = twoFingerTapCandidate.valid && now - twoFingerTapCandidate.startedAt <=
      TWO_FINGER_TAP_MAX_DURATION_MS && now - recentTwoFingerPauseAt > 550;
    twoFingerTapCandidate = null;
    if (shouldToggle) {
      recentTwoFingerPauseAt = now;
      requestTogglePause();
    }
  }
  return true;
}

function cancelTwoFingerTapPointer(pointerId) {
  if (!twoFingerTapCandidate || !twoFingerTapCandidate.pointers.has(pointerId)) return;
  twoFingerTapCandidate.valid = false;
  twoFingerTapCandidate.released.add(pointerId);
  if (twoFingerTapCandidate.released.size === twoFingerTapCandidate.pointers.size) {
    twoFingerTapCandidate = null;
  }
}

function refreshTouchPaddleTargets() {
  if (mouseDrag?.side !== 'left' && !tapGlides.has('left')) touchPaddleTargets.left = null;
  if (mouseDrag?.side !== 'right' && !tapGlides.has('right')) touchPaddleTargets.right = null;
  if (paused) {
    for (const touch of activeTouchPointers.values()) {
      const paddle = paddleForTouchSide(touch.side);
      touch.startGameY = touch.y;
      touch.startPaddleY = paddle ? paddle.y : touch.y - PADDLE_H / 2;
    }
    return;
  }
  for (const touch of activeTouchPointers.values()) {
    if (touch.tapMode) continue;
    const deltaY = touch.y - touch.startGameY;
    const targetY = touch.startPaddleY + deltaY * TOUCH_DRAG_GAIN;
    touchPaddleTargets[touch.side] = clamp(targetY, 0, H - PADDLE_H);
  }
}

function shouldServeFromTouchTap(touch) {
  const elapsed = performance.now() - touch.startTime;
  return touchTravelDistance(touch) < TAP_SLOP_PX && elapsed < 330 && (waitingForServe || levelCleared || campaignCleared || gameOver);
}

function handleCanvasPointerDown(e) {
  if (creditsActive) return;
  if (e.pointerType === 'mouse') return beginMouseDrag(e);
  if (e.pointerType !== "touch" && e.pointerType !== "pen") {
    return;
  }
  e.preventDefault();
  setTouchInputActive();
  const point = canvasPointFromClient(e.clientX, e.clientY);
  const touchSide = sideForTouchPoint(point);
  if (mouseDrag?.side === touchSide) cancelMouseDrag();
  const touchPaddle = paddleForTouchSide(touchSide);
  const tapMode = tapToMoveEnabled(touchSide);
  activeTouchPointers.set(e.pointerId, {
    tapMode,
    canTapMove: tapMode && canTapMoveNow(),
    side: touchSide,
    x: point.x,
    y: point.y,
    startGameY: point.y,
    startPaddleY: touchPaddle ? touchPaddle.y : point.y - PADDLE_H / 2,
    startClientX: e.clientX,
    startClientY: e.clientY,
    endClientX: e.clientX,
    endClientY: e.clientY,
    startTime: performance.now()
  });
  beginTwoFingerTapCandidate();
  refreshTouchPaddleTargets();
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {}
}

function handleCanvasPointerMove(e) {
  if (e.pointerType === 'mouse') return moveMouseDrag(e);
  if (!activeTouchPointers.has(e.pointerId)) {
    return;
  }
  e.preventDefault();
  const point = canvasPointFromClient(e.clientX, e.clientY);
  const touch = activeTouchPointers.get(e.pointerId);
  touch.x = point.x;
  touch.y = point.y;
  touch.endClientX = e.clientX;
  touch.endClientY = e.clientY;
  if (touch.canTapMove && touchTravelDistance(touch) >= TAP_SLOP_PX) touch.canTapMove = false;
  updateTwoFingerTapCandidate(e.pointerId, e.clientX, e.clientY);
  refreshTouchPaddleTargets();
}

function handleCanvasPointerUp(e) {
  if (e.pointerType === 'mouse') return endMouseDrag(e);
  if (!activeTouchPointers.has(e.pointerId)) {
    return;
  }
  e.preventDefault();
  const touch = activeTouchPointers.get(e.pointerId);
  touch.endClientX = e.clientX;
  touch.endClientY = e.clientY;
  const consumedByTwoFingerTap = finishTwoFingerTapPointer(e.pointerId, e.clientX, e.clientY);
  activeTouchPointers.delete(e.pointerId);
  refreshTouchPaddleTargets();
  if (consumedByTwoFingerTap) return;
  if (touch.canTapMove && canTapMoveNow() && touchTravelDistance(touch) < TAP_SLOP_PX) {
    const bounds = visiblePlayfieldBounds();
    touchPaddleTargets[touch.side] = clamp(touch.startGameY - PADDLE_H / 2, bounds.top, bounds.bottom - PADDLE_H);
    tapGlides.add(touch.side);
  } else if (shouldServeFromTouchTap(touch)) {
    requestServeOrContinue();
  }
}

function handleCanvasPointerCancel(e) {
  if (e.pointerType === 'mouse') {
    if (mouseDrag?.id === e.pointerId && !mouseDrag.released) cancelMouseDrag();
    return;
  }
  if (!activeTouchPointers.has(e.pointerId)) {
    return;
  }
  cancelTwoFingerTapPointer(e.pointerId);
  activeTouchPointers.delete(e.pointerId);
  refreshTouchPaddleTargets();
}
