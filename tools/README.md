# Development Tools

This folder has the scripts used to keep King Pong's different versions in sync, run tests and measure performance. Run them from the repository root.

## Keeping the Game in Sync

Shared game code lives in [`../game/`](../game/README.md). After changing it, run:

```sh
node tools/sync-gameplay.mjs
node tools/sync-gameplay.mjs --check
```

The first command updates the browser, Android, Windows and Linux game pages. The second checks that those files are current without changing them.

`shared-sections.mjs` handles shared pieces of the older HTML engine. `sync-online.mjs` puts the online code into the browser demo and platform pages and updates the matchmaking compatibility data. These are used by `sync-gameplay.mjs`; you normally don't run them separately.

## Tests

`test.mjs` runs the test groups defined in `test-suites.mjs`. For example:

```sh
node tools/test.mjs fast
node tools/test.mjs release --list
```

The [test README](../tests/README.md) explains the groups, browser setup and native test requirements.

## Other Scripts

`measure-ai.mjs` measures CPU and boss decisions under repeatable conditions. `network-diagnostics.js` supports network checks, and `test-lan-interop.py` helps test native LAN communication between platforms.

These scripts are for development. They aren't part of the game distributed to players.

## Checking performance against an earlier build

Pass a trusted, unpacked checkout as the baseline. The simulation comparison imports JavaScript from that checkout. Use Node 24 with the browser dependencies installed in this tree.

```sh
node tools/compare-campaign.mjs ../king-pong-before
node signaling/test/runtime-benchmark.mjs --baseline ../king-pong-before
node signaling/test/compare-rendering.mjs ../king-pong-before
```

The first command compares 1,200 fixed updates per arena in all four builds. It stops at the first mismatching tick. Each platform is compared with its own prior output. The second command warms two Chromium pages, alternates their order and prints seven timings plus the median for each batch. The blocked Split test deliberately fills the entire center band. A normal spawn is much cheaper. These timings do not measure FPS or network latency.

The third command compares canvas pixels across the 18 arenas and three Wall boss stages. It also checks pickup locations across a deterministic range of seeds and narrowing gaps. Run it with both trees on the same machine.
