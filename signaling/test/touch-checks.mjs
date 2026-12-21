import assert from 'node:assert/strict';

// preferences-browser advances the simulation manually. Real Chromium taps
// therefore test both pointer capture and movement after the finger lifts.
export async function checkTouchControls(page, platform) {
  const desktop = await page(platform);
  await desktop.locator('#menuToggle').click();
  await desktop.locator('#matchHelp summary').click();
  const switches = desktop.locator('#touchSwitches');
  assert.equal(await switches.isVisible(), platform === 'Android', platform + ' mouse-only visibility');
  await desktop.locator('#matchHelp summary').dispatchEvent('pointerdown', {pointerType:'touch'});
  assert.ok(await switches.isVisible(), 'first touch reveals controls even with zero reported touch points');
  assert.ok(await desktop.locator('#mouseSwitches').isVisible(), 'hybrid retains desktop options');
  await desktop.context().close();

  const p = await page(platform, {hasTouch:true, viewport:{width:844,height:390}});
  const tap = id => p.locator('#' + id).tap({timeout:5000});
  await tap('menuToggle');
  await tap('matchHelp summary');
  assert.equal(await p.locator('#helpKeyboard').isVisible(), false, 'touch-only menu');
  assert.equal(await p.locator('#tapToMoveSlide').getAttribute('aria-pressed'), 'true');
  assert.equal(await p.locator('#tapToMoveP2Row').isVisible(), false);
  await tap('tapToMoveTap');
  assert.equal(await p.locator('#tapToMoveSlide').getAttribute('aria-pressed'), 'false');
  assert.equal(await p.locator('#tapToMoveTap').getAttribute('aria-pressed'), 'true');
  await tap('tapToMoveSlide');
  assert.equal(await p.locator('#tapToMoveTap').getAttribute('aria-pressed'), 'false');
  await tap('tapToMoveTap');
  await p.mouse.click(2, 2);
  assert.ok(await p.locator('#helpKeyboard').isVisible(), 'hardware mouse reveals desktop controls');
  await p.locator('#mouseMoveDrag').click();
  assert.equal(await p.locator('#tapToMoveTap').getAttribute('aria-pressed'), 'true');
  await p.locator('#mouseMoveKeys').click();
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

  await p.evaluate(() => { showTitleScreen(); startTwoPlayerFromTitle(); });
  await tap('setupMenuButton');
  await tap('matchHelp summary');
  assert.ok(await p.locator('#tapToMoveP2Row').isVisible());
  assert.equal(await p.locator('#tapToMoveP2Slide').getAttribute('aria-pressed'), 'true');
  await tap('tapToMoveP2Tap');
  assert.deepEqual(await p.evaluate(() => {
    const backup = makeSaveBackup();
    loadSaveSlot(1);
    const defaults = [playerPreference('tapToMove'), playerPreference('tapToMoveP2')];
    applyImportedSaveBackup(parseSaveBackup(backup));
    loadSaveSlot(0);
    return [...defaults, playerPreference('tapToMove'), playerPreference('tapToMoveP2')];
  }), [false,false,true,true]);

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
    step(24);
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
    event('down',2,.2,.2); event('move',2,.2,.8); event('up',2,.2,.2);
    step();
    result.cancel = left.y === center && !tapGlides.size;
    hit(.2,.8);
    setMenusVisible(true);
    result.menu = !tapGlides.size;
    setMenusVisible(false);

    savePlayerPreference('tapToMoveP2',false);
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

    // A guest always uses the main setting, despite the world-space right paddle.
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
  for (const check of ['cancel','menu','mixed','keyboard','gamepad','blur','host','guest','destination','pending','arrived','reset'])
    assert.equal(results[check], true, platform + ' ' + check);
  await p.context().close();
}
