import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {root} from './helpers/game-source.mjs';

const asset = readFileSync(new URL('docs/audio/secret-boss-v1.ogg', root));
const script = readFileSync(new URL('game/boss-audio.js', root), 'utf8');
const context = vm.createContext({window: {crypto, addEventListener() {}}, crypto, document: {addEventListener() {}}});
vm.runInContext(script, context);

test('optional audio preserves split chunks and checks the expected size and hash', async () => {
  const response = new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < asset.length; i += 4093) controller.enqueue(asset.subarray(i, i + 4093));
      controller.close();
    },
  }));
  assert.deepEqual(Buffer.from(await context.readBossAudioResponse(response)), asset);
  await assert.rejects(context.readBossAudioResponse(new Response(asset.subarray(1))), /audio size/);
  const changed = Buffer.from(asset);
  changed[changed.length - 1] ^= 1;
  await assert.rejects(context.readBossAudioResponse(new Response(changed)), /audio hash/);
});

test('oversized cache or network audio cancels the reader immediately', async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(asset);
      controller.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(context.readBossAudioResponse(response), /audio size/);
  assert.equal(cancelled, true);
});
