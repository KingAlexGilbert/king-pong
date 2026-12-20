// Compare game canvases from two trusted source trees in one Chromium build.
// The saved pixel digests are transient to avoid browser-specific golden files.
import assert from 'node:assert/strict';
import {resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {builds, root} from '../../tests/helpers/game-source.mjs';
import {staticServer, closeStaticServer} from './static-server.mjs';

if (!process.argv[2]) throw Error('Provide a trusted baseline checkout path');
const baseline = pathToFileURL(resolve(process.argv[2]) + sep);
const browser = await chromium.launch();

async function sample(server, path) {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({viewport: {width: 960, height: 720}});
  try {
    await page.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    await page.addInitScript(() => {
      window.requestAnimationFrame = () => 1;
      performance.now = () => 1000;
      Date.now = () => 1800000000000;
      let seed = 12345;
      Math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
      Object.defineProperty(window, 'KING_PONG_SIGNALING_URL', {get: () => '', set() {}});
    });
    await page.goto(origin + '/' + path);
    return await page.evaluate(async () => {
      await document.fonts.ready;
      hideTitleScreen();
      saveData.completedLevels.fill(true);
      saveData.highestUnlockedLevel = 17;
      saveData.bossUnlocked = saveData.muteAll = true;
      gameWindowFocused = royalRotateDismissed = true;
      window.hideFirstStartControls?.();
      const frames = [], spawns = [];
      async function record() {
        const current = captureVisualState(), previous = captureVisualState();
        previous.ball.x -= 3.25;
        previous.left.y -= 1.2;
        previous.bossBalls.forEach(b => b.x -= 1.5);
        draw(interpolateVisualState(previous, current, .5));
        const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
        const bytes = await crypto.subtle.digest('SHA-256', pixels);
        frames.push([...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join(''));
      }
      for (let i = 0; i < 18; i++) {
        mode = 1;
        setLevelByAbsoluteIndex(i, true);
        mode = 1;
        frame = 12;
        activeCampaign = Math.floor(i / 6);
        levelIndex = i % 6;
        matchArenaId = i;
        cloneHazards();
        resetBall(1, false);
        paused = gameOver = waitingForServe = false;
        for (let j = 0; j < 15; j++) {
          frame++;
          updateHazards();
          updateCPU();
          updateBall();
        }
        await record();
        for (let j = 0; j < 192; j++) {
          royalRallyId = j;
          royalPickupIndex = j % 8;
          royalRallyTick = j * 480 + 180;
          spawns.push(findRoyalPickupSpot(['split', 'rush', 'guard'][j % 3]));
        }
      }
      // Shrinking gaps exercise exact clearance and the full-band fallback.
      for (let i = 0; i < 12; i++) {
        hazards = [
          {type: 'rect', x: 250, y: 0, w: 140, h: H / 2 - 18 + i},
          {type: 'rect', x: 250, y: H / 2 + 18 - i, w: 140, h: H / 2},
        ];
        spawns.push(findRoyalPickupSpot('split'));
      }
      startBossFight(false);
      for (let n = 1; n <= 3; n++) {
        if (n > 1) bossBalls.push(createBossBall(n - 1, n === 2 ? 1 : -1));
        if (n === 3) bossEnemyHealth = 3;
        if (bossBalls.length !== n || mode !== 4) throw Error('Boss fixture failed');
        await record();
      }
      return {frames, spawns};
    });
  } finally {
    await page.close();
  }
}

const servers = [];
try {
  for (const dir of [baseline, root]) servers.push(await staticServer(dir));
  for (const [platform, path] of Object.entries(builds)) {
    const before = await sample(servers[0], path);
    const after = await sample(servers[1], path);
    assert.equal(new Set(after.frames).size, 21, platform + ' distinct frames');
    for (const group of ['frames', 'spawns']) {
      assert.equal(after[group].length, before[group].length);
      after[group].forEach((value, i) => assert.deepEqual(value, before[group][i], `${platform} ${group} #${i + 1}`));
    }
    console.log(platform, after.frames.length, 'matching frames and', after.spawns.length, 'matching spawn decisions');
  }
} finally {
  await browser.close();
  for (const server of servers) await closeStaticServer(server);
}
