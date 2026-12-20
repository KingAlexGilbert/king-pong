// Local CPU measurements. Run against a trusted tree with --baseline PATH.
// Samples alternate page order. Setup, packet creation and warm-up are untimed.
import assert from 'node:assert/strict';
import {resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {root} from '../../tests/helpers/game-source.mjs';
import {staticServer, closeStaticServer} from './static-server.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--baseline')) {
  throw Error('Usage: node signaling/test/runtime-benchmark.mjs [--baseline PATH]');
}
const roots = args.length ? [pathToFileURL(resolve(args[1]) + sep), root] : [root];
const browser = await chromium.launch();
const runs = [];
try {
  for (const dir of roots) {
    const server = await staticServer(dir);
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    runs.push({server, page, samples: {}});
    await page.addInitScript(() => {
      window.requestAnimationFrame = () => 1;
      Math.random = () => .5;
      Object.defineProperty(window, 'KING_PONG_SIGNALING_URL', {get: () => '', set() {}});
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    await page.goto(origin + '/docs/demo/');
    await page.evaluate(() => {
      hideTitleScreen();
      startOnlineSetup(false);
      mode = 2;
      lanRole = 'host';
      onlineSession = {close() {}, fail(code) { throw Error(code); }};
      onlineGameBlocked = false;
      lanConnected = onlineHasState = gameWindowFocused = royalRotateDismissed = true;
      lanRoomCode = 'ABCDE';
      onlineMatchFlow = null;
      saveData.muteAll = true;
      setLevelByAbsoluteIndex(8, true);
      resetMatchConnectionState();
      resetPaddles();
      resetBall(1, false);
      paused = false;
      onlineWireReady = onlinePointServeReady = true;
      let raw;
      lanChannel = {readyState: 'open', bufferedAmount: 0, send(text) { raw = text; }};
      onlineControlChannel = {readyState: 'open', bufferedAmount: 0, send() {}};
      onlineSendLanState(true);
      const tuple = JSON.parse(raw);
      if (tuple[2] !== 's') throw Error('Expected compact snapshot');
      const arena = hazards;
      const blocked = [{type: 'rect', x: 250, y: 0, w: 140, h: H}];
      const circle = {type: 'circle', x: 105, y: 65, r: 15};
      const from = captureVisualState(), to = captureVisualState();
      from.ball.x -= 2;
      let seq = 0, sum = 0;
      window.sample = () => {
        const timings = {};
        function measure(name, count, task) {
          const start = performance.now();
          for (let i = 0; i < count; i++) task(i);
          timings[name] = {count, ms: performance.now() - start};
        }
        hazards = arena;
        lanRole = 'none';
        mode = 1;
        activeCampaign = 0;
        levelIndex = 0;
        measure('cpuProfile', 300000, () => { sum += getCpuConfig().reaction; });
        measure('circleMiss', 600000, i => {
          ball.x = 300 + (i & 63);
          sum += Number(resolveCircleCollision(circle, true));
        });
        measure('interpolation', 40000, i => {
          const view = interpolateVisualState(from, to, (i & 7) / 8);
          sum += view.ball.x + view.left.y;
        });
        hazards = blocked;
        measure('blockedSplit', 15, () => {
          if (findRoyalPickupSpot('split') !== null) throw Error('Expected a blocked band');
        });
        hazards = arena;
        mode = 2;
        activeCampaign = 1;
        levelIndex = 2;
        lanRole = 'guest';
        const packets = Array.from({length: 3000}, () => {
          tuple[4] = ++seq;
          tuple[5] = seq * 3;
          return JSON.stringify(tuple);
        });
        measure('guestState', packets.length, i => handleLanMessage(packets[i]));
        if (lanLastStateSeq !== seq) throw Error('Dropped snapshot ' + seq);
        return {timings, sum, seq};
      };
    });
  }
  for (let i = 0; i < 9; i++) {
    let previous;
    for (const run of i % 2 ? [...runs].reverse() : runs) {
      const {timings, sum, seq} = await run.page.evaluate(() => window.sample());
      if (previous) assert.deepEqual({sum, seq}, previous);
      previous = {sum, seq};
      if (i < 2) continue;
      for (const [key, {count, ms}] of Object.entries(timings)) {
        const row = run.samples[key] ??= {count, ms: []};
        row.ms.push(ms);
      }
    }
  }
  for (const {samples} of runs) {
    for (const row of Object.values(samples)) row.medianMs = [...row.ms].sort((a, b) => a - b)[3];
  }
  console.log(JSON.stringify({chromium: browser.version(), runs: runs.map(r => r.samples)}, null, 2));
} finally {
  await browser.close();
  for (const run of runs) await closeStaticServer(run.server);
}
