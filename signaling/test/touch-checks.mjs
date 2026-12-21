import assert from 'node:assert/strict';

// preferences-browser advances the simulation manually. Real Chromium taps
// therefore test both pointer capture and movement after the finger lifts.
export async function checkTouchControls(page, platform) {
  const desktop = await page(platform);
  await desktop.locator('#menuToggle').click();
  await desktop.locator('#matchHelp summary').click();
  const switches = desktop.locator('#tapToMove');
  assert.equal(await switches.isVisible(), platform === 'Android', platform + ' mouse-only visibility');
  await desktop.locator('#matchHelp summary').dispatchEvent('pointerdown', {pointerType:'touch'});
  assert.ok(await switches.isVisible(), 'first touch reveals controls even with zero reported touch points');
  assert.ok(await desktop.locator('#helpMouseDrag').isVisible(), 'hybrid retains desktop options');
  await desktop.context().close();

  const p = await page(platform, {hasTouch:true, isMobile:true, viewport:{width:844,height:390}});
  const tap = id => p.locator('#' + id).tap({timeout:5000});
  await tap('menuToggle');
  await tap('matchHelp summary');
  assert.equal(await p.locator('#helpKeyboard').isVisible(), false, 'touch-only menu');
  const toggle = p.getByRole('switch', {name:'Touch-to-move', exact:true});
  assert.equal(await toggle.count(), 1);
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.match(await p.locator('#tapToMoveNote').innerText(), /Drag anytime/);
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await tap('menuToggle');
  await tap('titleCampaignButton');
  await tap('game');
  assert.equal(await p.evaluate(() => waitingForServe), false, 'default touch serves');
  const start = await p.evaluate(() => left.y);
  const court = await p.locator('#game').boundingBox();
  await p.touchscreen.tap(Math.round(court.x+court.width*.6), Math.round(court.y+court.height*.8));
  assert.equal(await p.evaluate(() => { updatePlayerPaddles([]); return left.y; }), start,
    'disabled tap cannot move the paddle');
  await p.reload();
  await tap('menuToggle');
  await tap('matchHelp summary');
  await toggle.tap();
  await p.mouse.click(2, 2);
  assert.ok(await p.locator('#helpKeyboard').isVisible(), 'hardware mouse reveals desktop controls');
  assert.equal(await p.locator('#helpKeyboard button').count(), 0);
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await p.reload();
  assert.equal(await p.evaluate(() => playerPreference('tapToMove')), true);
  await tap('titleCampaignButton');
  const y = () => p.evaluate(() => left.y);
  const initial = await y();
  await tap('game');
  assert.equal(await p.evaluate(() => waitingForServe), false);
  assert.equal(await y(), initial, 'serve tap only serves');
  const box = await p.locator('#game').boundingBox();
  const aim = fraction => p.touchscreen.tap(Math.round(box.x+box.width*.7), Math.round(box.y+box.height*fraction));
  const advance = ticks => p.evaluate(n => {
    const positions = [];
    for (let i=0; i<n; i++) { updatePlayerPaddles([]); positions.push(left.y); }
    return positions;
  }, ticks);
  await aim(.8);
  assert.equal(await y(), initial, 'no teleport on release');
  const [first, second] = await advance(2);
  assert.ok(initial < first && first < second && second < 352, 'glide continues after release');
  await aim(.25);
  const trace = await advance(24);
  assert.ok(trace[0] < second && trace.every((pos,i) => !i || pos <= trace[i-1]), 'retarget without overshoot');
  assert.ok(Math.abs(trace.at(-1) + 32 - 120) < 3, 'center follows the tapped row at the actual canvas scale');

  // Exercise both modes against the same controlled timestamps. Use the live
  // handlers so gesture classification, capture loss and physics all run.
  const checks = await p.evaluate(() => {
    const passed = {};
    const rect = canvas.getBoundingClientRect();
    const fire = (action, y, pointerId = 10, dx = 0) => canvas.dispatchEvent(new PointerEvent(
      action === 'lostpointercapture' ? action : 'pointer' + action, {
        pointerType: 'touch', pointerId, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width * .25 + dx, clientY: rect.top + rect.height * y
      }));
    const tick = () => { updatePlayerPaddles([]); return left.y; };
    const idle = () => !tapGlides.size && !touchDrags.size && touchPaddleTargets.left === null;
    const tap = y => { fire('down', y); fire('up', y); };
    const clock = performance.now;
    let time = 5000;
    performance.now = () => time;
    try {
      for (const enabled of [false, true]) {
        saveData.tapToMove = enabled;
        clearHeldInput();
        resetPaddles();
        const base = left.y;
        const check = (name, ok) => { passed[name + ' / ' + enabled] = ok; };
        fire('down', .2); time += 480; fire('up', .2);
        check('hold', tick() === base && idle());
        fire('down', .5); fire('move', .54);
        const firstStep = tick();
        check('immediate drag', firstStep > base && firstStep <= base + PADDLE_SPEED);
        fire('up', .54);
        check('lift stops drag', tick() === firstStep && idle());
        time += 40; tap(.05);
        check('no regrip tap', tick() === firstStep && idle());
        fire('down', .2); fire('move', .12);
        check('regrip can drag immediately', tick() < firstStep);
        fire('up', .12);
        time += 200;
        const before = left.y;
        fire('down', .9); fire('move', .92); fire('move', .9); fire('up', .9);
        check('out and back stays a drag', tick() === before && idle());
        time += 200;
        fire('down', .8); fire('move', .8, 10, 12); fire('up', .8);
        check('horizontal reposition', tick() === before && idle());
        time += 200;
        fire('down', .5); fire('move', .8); fire('up', .8);
        const flick = tick();
        check('sub-frame flick', flick > before && tick() === flick && idle());
        for (const end of ['cancel','lostpointercapture']) {
          fire('down', .5); fire('move', .3); fire(end, .3); fire('up', .3);
          check(end, tick() === flick && idle());
        }
        time += 200;
        fire('down', .1); fire('move', .1, 10, 2); time += 80; fire('up', .1);
        const gliding = tick();
        check('small jitter', enabled ? gliding < flick && tapGlides.has('left') : gliding === flick && idle());
        fire('down', .6); fire('move', .8);
        const takeOver = tick();
        check('drag takes over', takeOver > gliding && !tapGlides.size);
        fire('down', .2, 11); fire('up', .8);
        fire('move', .1, 11);
        check('overlapping regrip', tick() < takeOver && !paused);
        fire('up', .1, 11);
        check('no stray glide', idle() && !activeTouchPointers.size);
        time += 200;
        fire('down', .8); setMenusVisible(true); fire('up', .8);
        tap(.9); check('menu blocks pending and new taps', idle() && !activeTouchPointers.size);
        setMenusVisible(false);
        fire('down', .3); fire('move', .1);
        clearHeldInput(); fire('up', .1);
        check('focus loss clears held input', idle() && !activeTouchPointers.size);
      }
    } finally { performance.now = clock; }
    return passed;
  });
  for (const [name, ok] of Object.entries(checks)) assert.equal(ok, true, platform + ': ' + name);

  // Send a real touch sequence: pointer-only events cannot exercise browser
  // fling handling, which can suppress a button click right after a swipe.
  const cdp = await p.context().newCDPSession(p);
  const swipe = (type, fraction) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints:
    fraction == null ? [] : [{id:1, x:box.x+box.width*.4, y:box.y+box.height*fraction}]});

  // Use real touches to clear, continue and retry. No synthetic mouse click
  // should leak through and serve the next rally.
  for (const enabled of [false, true]) {
    await p.evaluate(enabled => {
      saveData.tapToMove = enabled;
      waitingForServe = false;
      left.score = currentLevel().goal - 1;
      pointForPlayer();
      syncRoyalUi(true);
    }, enabled);
    assert.ok(await p.evaluate(() => levelCleared));
    await tap('game');
    assert.deepEqual(await p.evaluate(() => [levelCleared,waitingForServe,tapGlides.size]), [false,true,0]);
    await tap('game');
    assert.equal(await p.evaluate(() => waitingForServe), false);
    await p.evaluate(() => { right.score = currentLevel().goal - 1; pointForCpu(); syncRoyalUi(true); });
    await tap('game');
    assert.deepEqual(await p.evaluate(() => [gameOver,waitingForServe,tapGlides.size]), [false,true,0]);
    await tap('game');
    const before = await y();
    await swipe('touchStart', .5);
    await swipe('touchMove', .25);
    const [moved] = await advance(1);
    assert.ok(moved < before, 'real swipe starts on the first tick');
    await swipe('touchEnd');
    await tap('matchPause');
    assert.ok(await p.evaluate(() => paused && !activeTouchPointers.size), 'pause immediately after a swipe');
    await tap('matchPause');
    assert.ok(await p.evaluate(() => hasResumeCountdown() && !activeTouchPointers.size));
    await p.evaluate(() => { paused = false; resumeCountdownEndAt = 0; syncRoyalUi(true); });
  }

  await cdp.detach();
  await p.evaluate(() => { showTitleScreen(); startTwoPlayerFromTitle(); });
  await tap('setupMenuButton');
  await tap('matchHelp summary');
  assert.equal(await toggle.count(), 1, 'one switch even in shared play');
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  assert.deepEqual(await p.evaluate(() => {
    const backup = makeSaveBackup();
    loadSaveSlot(1);
    const defaults = playerPreference('tapToMove');
    applyImportedSaveBackup(parseSaveBackup(backup));
    loadSaveSlot(0);
    return [defaults, playerPreference('tapToMove')];
  }), [false,true]);

  const results = await p.evaluate(() => {
    startTwoPlayerMode(true,false);
    hideTitleScreen();
    waitingForServe = paused = false;
    setMenusVisible(false);
    gameWindowFocused = true;
    const rect = canvas.getBoundingClientRect();
    const event = (type, id, x, y) => canvas.dispatchEvent(new PointerEvent('pointer' + type, {
      pointerType:'touch', pointerId:id, bubbles:true, cancelable:true,
      clientX:rect.left + rect.width*x, clientY:rect.top + rect.height*y
    }));
    const hit = (x,y) => { event('down',1,x,y); event('up',1,x,y); };
    const step = (n=1) => { for (let i=0; i<n; i++) updatePlayerPaddles([]); };
    const pos = () => [left.y, right.y];
    const {top,bottom} = visiblePlayfieldBounds();
    const result = {limits:[top,bottom-PADDLE_H]};

    // On the same display, opposite halves are independent. Same-half pairs pause.
    event('down',1,.2,0); event('down',2,.8,1);
    event('up',1,.2,0); event('up',2,.8,1);
    step(Math.ceil(H / PADDLE_SPEED));
    result.edges = pos();
    hit(.2,1); step();
    result.moving = left.y;
    recentTwoFingerPauseAt = -1000;
    event('down',3,.1,.4); event('down',4,.2,.5);
    event('up',4,.2,.5); event('up',3,.1,.4);
    result.pause = [paused,tapGlides.size];
    paused = false;
    resetPaddles();
    const center = left.y;
    event('down',1,.2,.1); event('cancel',1,.2,.1);
    event('down',2,.2,.2); event('move',2,.2,.8); event('move',2,.2,.2); event('up',2,.2,.2);
    step();
    result.cancel = left.y === center && !tapGlides.size;
    hit(.2,.8);
    setMenusVisible(true);
    result.menu = !tapGlides.size;
    setMenusVisible(false);

    resetPaddles();
    event('down',2,.8,.5); event('move',2,.8,.6);
    hit(.2,.1); step();
    result.mixed = left.y < center && right.y > center && !paused;
    event('up',2,.8,.6);
    const before = left.y;
    keys.add('s'); step(); keys.clear();
    result.keyboard = left.y > before && !tapGlides.size;
    hit(.2,.05); updatePlayerPaddles([{axes:[0,1],buttons:[]}]);
    result.gamepad = !tapGlides.size;
    hit(.2,.8); clearHeldInput();
    result.blur = !tapGlides.size && touchPaddleTargets.left === null;

    // A guest controls its own world-space right paddle regardless of the tap location.
    lanConnected = true; lanChannel = {readyState:'open'};
    for (const role of ['host','guest']) {
      lanRole = role;
      resetPaddles();
      hit(role === 'host' ? .8 : .2,.9);
      step();
      const [own,other] = role === 'host' ? pos() : pos().reverse();
      result[role] = own > center && own <= center + PADDLE_SPEED && other === center;
      if (role === 'guest') {
        const goal = readLocalLanInput([]).targetY;
        result.destination = goal > own;
        queueGuestSnapshot({seq:1,tick:1,rightY:center});
        step(60);
        result.pending = readLocalLanInput([]).targetY === goal;
        queueGuestSnapshot({seq:2,tick:2,rightY:goal});
        step();
        result.arrived = readLocalLanInput([]).targetY === null;
        // Native LAN guests send input even when local prediction isn't running.
        hit(.8,.18);
        keys.add('s');
        sendGuestPaddleInput([]);
        result.guestKeys = !tapGlides.size && readLocalLanInput([]).axis === 1;
        keys.clear();
        const sent = [];
        lanChannel.send = raw => {
          const message = JSON.parse(raw);
          if (message.type === 'input') sent.push(message.targetY);
        };
        event('down',7,.2,.6); event('move',7,.2,.3); event('up',7,.2,.3);
        frame = 1; sendGuestPaddleInput([]);
        frame = 2; sendGuestPaddleInput([]);
        result.guestFlick = Number.isFinite(sent[0]) && sent[1] === null;
      }
    }
    lanRole = 'none'; lanConnected = false; lanChannel = null;
    resetPaddles(); step();
    result.reset = !tapGlides.size && left.y === center && right.y === center;
    return result;
  });
  assert.deepEqual(results.edges, results.limits);
  assert.ok(results.moving > results.limits[0]);
  assert.deepEqual(results.pause, [true,0]);
  for (const check of ['cancel','menu','mixed','keyboard','gamepad','blur','host','guest','destination','pending','arrived','guestKeys','guestFlick','reset'])
    assert.equal(results[check], true, platform + ' ' + check);
  await p.context().close();
}
