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

// Classify a tap only on release. Dragging never waits for a timer.
const TOUCH_DRAG_PX = 4;
const SERVE_TAP_PX = 16;
const TOUCH_TAP_MS = 240;
const TOUCH_REGRIP_MS = 120;
const lastDragEnd = {left: -Infinity, right: -Infinity};
const touchDrags = new Map();
const tapGlides = new Set();

function stopTapGlide(side) {
  if (tapGlides.delete(side)) touchPaddleTargets[side] = null;
}

function stopTouchDrag(side) {
  if (touchDrags.delete(side)) touchPaddleTargets[side] = null;
}

function cancelPointerMoves() {
  cancelMouseDrag();
  for (const side of tapGlides) stopTapGlide(side);
  for (const side of touchDrags.keys()) stopTouchDrag(side);
  for (const touch of activeTouchPointers.values()) {
    touch.canTapMove = false;
    touch.canDrag = false;
  }
  lastDragEnd.left = lastDragEnd.right = -Infinity;
}

// A flick can start and finish between frames. Consume its last movement
// once, at the usual speed, then stop. A cancelled flick never moves.
function finishTouchStep() {
  for (const [side, touch] of touchDrags) {
    if (touch.released) stopTouchDrag(side);
    else touch.pending = false;
  }
}

function canTapMoveNow() {
  return !paused && !waitingForServe && !gameOver && !levelCleared &&
    !campaignCleared && !customPreviewActive && courtInputAvailable();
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
    // State snapshots round to hundredths of a game unit.
    if (Math.abs(paddleForTouchSide(side).y - goal) < .01 && (actual == null || Math.abs(actual - goal) < .01))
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
  if (first.dragging || second.dragging ||
      (first.side !== second.side && playerPreference('tapToMove') && !paused)) {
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

function handleCanvasPointerDown(e) {
  if (e.pointerType === 'mouse') return beginMouseDrag(e);
  if ((e.pointerType !== 'touch' && e.pointerType !== 'pen') || !courtInputAvailable()) return;
  e.preventDefault();
  setTouchInputActive();
  const point = canvasPointFromClient(e.clientX, e.clientY);
  const side = sideForTouchPoint(point);
  const now = performance.now();
  if (mouseDrag?.side === side) cancelMouseDrag();
  stopTapGlide(side);
  if (touchDrags.get(side)?.released) stopTouchDrag(side);

  // Overlapping fingers on a paddle are a regrip or a pause gesture. Neither
  // may submit a destination. Opposite halves stay independent in local play.
  let overlap = false;
  for (const other of activeTouchPointers.values()) {
    if (other.side !== side) continue;
    overlap = true;
    other.canTapMove = other.canServe = false;
  }
  activeTouchPointers.set(e.pointerId, {
    side, startTime: now, startClientX: e.clientX, startClientY: e.clientY,
    startGameY: point.y, startPaddleY: paddleForTouchSide(side).y,
    canDrag: !paused && !gameOver && !levelCleared && !campaignCleared,
    canServe: !overlap && !paused && !pointServeCountdownActive() &&
      (waitingForServe || levelCleared || campaignCleared || gameOver),
    canTapMove: !overlap && playerPreference('tapToMove') && canTapMoveNow() &&
      now - lastDragEnd[side] >= TOUCH_REGRIP_MS
  });
  beginTwoFingerTapCandidate();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
}

function handleCanvasPointerMove(e) {
  if (e.pointerType === 'mouse') return moveMouseDrag(e);
  const touch = activeTouchPointers.get(e.pointerId);
  if (!touch) return;
  e.preventDefault();
  touch.endClientX = e.clientX;
  touch.endClientY = e.clientY;
  updateTwoFingerTapCandidate(e.pointerId, e.clientX, e.clientY);
  if (!touch.dragging && touchTravelDistance(touch) < (touch.canServe ? SERVE_TAP_PX : TOUCH_DRAG_PX)) return;
  touch.dragging = true;
  touch.canTapMove = touch.canServe = false;
  if (!touch.canDrag || paused) return;
  const side = touch.side;
  const y = canvasPointFromClient(e.clientX, e.clientY).y;
  const owner = touchDrags.get(side);
  if (owner && owner !== touch && !owner.released) {
    // Do not pull the paddle back toward a second finger's original position.
    touch.startGameY = y;
    touch.startPaddleY = paddleForTouchSide(side).y;
    return;
  }
  if (twoFingerTapCandidate) twoFingerTapCandidate.valid = false;
  touch.pending = true;
  touchDrags.set(side, touch);
  touchPaddleTargets[side] = clamp(touch.startPaddleY + (y - touch.startGameY) * TOUCH_DRAG_GAIN, 0, H - PADDLE_H);
}

function releaseTouch(touch, cancelled) {
  const side = touch.side;
  if (touchDrags.get(side) !== touch) return;
  lastDragEnd[side] = performance.now();
  if (touch.pending && !cancelled) touch.released = true;
  else stopTouchDrag(side);
  for (const other of activeTouchPointers.values()) {
    if (other.side === side) other.startPaddleY = paddleForTouchSide(side).y;
  }
}

function handleCanvasPointerUp(e) {
  if (e.pointerType === 'mouse') return endMouseDrag(e);
  const touch = activeTouchPointers.get(e.pointerId);
  if (!touch) return;
  e.preventDefault();
  touch.endClientX = e.clientX;
  touch.endClientY = e.clientY;
  const consumed = finishTwoFingerTapPointer(e.pointerId, e.clientX, e.clientY);
  activeTouchPointers.delete(e.pointerId);
  releaseTouch(touch, false);
  if (consumed || touch.dragging || !courtInputAvailable()) return;
  const elapsed = performance.now() - touch.startTime;
  if (touch.canServe && !paused && elapsed < 330 && touchTravelDistance(touch) < SERVE_TAP_PX &&
      (waitingForServe || levelCleared || campaignCleared || gameOver)) {
    requestServeOrContinue();
  } else if (touch.canTapMove && elapsed <= TOUCH_TAP_MS &&
      touchTravelDistance(touch) < TOUCH_DRAG_PX && canTapMoveNow()) {
    const bounds = visiblePlayfieldBounds();
    touchPaddleTargets[touch.side] = clamp(touch.startGameY - PADDLE_H / 2, bounds.top, bounds.bottom - PADDLE_H);
    tapGlides.add(touch.side);
  }
}

function handleCanvasPointerCancel(e) {
  if (e.pointerType === 'mouse') {
    if (mouseDrag?.id === e.pointerId && !mouseDrag.released) cancelMouseDrag();
    return;
  }
  const touch = activeTouchPointers.get(e.pointerId);
  if (!touch) return;
  cancelTwoFingerTapPointer(e.pointerId);
  activeTouchPointers.delete(e.pointerId);
  releaseTouch(touch, true);
}
