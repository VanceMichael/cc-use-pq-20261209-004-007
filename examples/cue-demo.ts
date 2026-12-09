import assert from 'node:assert/strict';
import { compareRehearsals } from '../src/rehearsal/difference.js';
import { rehearse, summarizeZones, viewAt } from '../src/rehearsal/report.js';
import {
  cueAfterPaperWithdrawn,
  cueFull,
  cueLastSourceGone,
  packet,
  venue,
} from './scenes.js';

const fullPackets = cueFull.map(packet);
const afterPaperPackets = cueAfterPaperWithdrawn.map(packet);
const lastGonePackets = cueLastSourceGone.map(packet);

const before = rehearse(venue, fullPackets);
const afterOne = rehearse(venue, afterPaperPackets);
const afterLast = rehearse(venue, lastGonePackets);

// Two sources declare the same common cue at the segment boundary -> one record.
assert.equal(before.cues.length, 1);
const flash = before.cues[0]!;
assert.equal(flash.id, 'boot-flash');
assert.equal(flash.at, 10);
assert.equal(flash.fixture, 'arch');
assert.equal(flash.sourceCount, 2);
assert.deepEqual(flash.sources, ['paper/bridge-boot-paper', 'thread/bridge-boot-thread']);
assert.deepEqual(flash.colour, [255, 255, 255]);
assert.equal(flash.state, 'blocked');

// Withdrawing one group's bridge program leaves the flash from the last source.
assert.equal(afterOne.cues.length, 1);
assert.equal(afterOne.cues[0]!.sourceCount, 1);
assert.deepEqual(afterOne.cues[0]!.sources, ['thread/bridge-boot-thread']);
const frameAtBoundary = viewAt(afterOne, 10, 'bridge');
assert.equal(frameAtBoundary.cues.length, 1);
assert.equal(frameAtBoundary.cues[0]!.key, flash.key);

// Withdrawing the final source removes the flash; the old program stays reviewable.
assert.equal(afterLast.cues.length, 0);
const oldFrame = viewAt(afterLast, 10, 'bridge');
assert.deepEqual(oldFrame.lamps[0]!.colour, [0, 76, 162]);
assert.equal(oldFrame.cues.length, 0);

// The switch comparison records the source shrink and the final removal.
const switchOne = compareRehearsals(before, afterOne);
assert.deepEqual(switchOne.cues.map(row => row.kind), ['source-changed']);
assert.deepEqual(switchOne.cues[0]!.afterSources, ['thread/bridge-boot-thread']);
const switchLast = compareRehearsals(before, afterLast);
assert.deepEqual(switchLast.cues.map(row => [row.kind, row.id]), [['removed', 'boot-flash']]);
assert.ok(switchLast.branches.some(row => row.circuit === 'north' && row.start === 0));

// Instantaneous records never enter continuous-lit duration tallies.
const zones = summarizeZones(before);
assert.deepEqual(zones.find(row => row.zone === 'bridge'),
  { zone: 'bridge', usedTicks: 20, litTicks: 20, fixtures: 2, usableFixtures: 2 });

console.log(JSON.stringify({
  flash: {
    key: flash.key, at: flash.at, sources: flash.sources,
    peakAmount: Number(flash.peakAmount.toFixed(2)), state: flash.state,
  },
  afterPaperWithdrawn: afterOne.cues.map(row => ({ sources: row.sources, state: row.state })),
  afterLastSourceGone: afterLast.cues.length,
  switchKinds: switchLast.cues.map(row => row.kind),
  northOutcome: { before: before.outcome, afterLast: afterLast.outcome },
}, null, 2));
