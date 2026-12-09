import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  bridgeKept,
  cueAfterPaperWithdrawn,
  cueFull,
  cueLastSourceGone,
  packet,
  sharedBootPaper,
  sharedBootThread,
  venue,
} from '../examples/scenes.js';
import { packScript } from '../src/file/import.js';
import { decodeScore, encodeScore, type Score } from '../src/file/score.js';
import { Cursor, hash } from '../src/file/octets.js';
import { admit, parseVenue } from '../src/fixture/venue.js';
import { compose } from '../src/timeline/compose.js';
import { rehearse, summarizeZones, viewAt } from '../src/rehearsal/report.js';
import { summarizeContributions } from '../src/rehearsal/contributors.js';
import { compareRehearsals } from '../src/rehearsal/difference.js';
import { isolateEvidence } from '../src/rehearsal/evidence.js';
import { collectCues } from '../src/rehearsal/cues.js';
import { collectCues as commonCuesEntry } from '../src/rehearsal/commonCues.js';
import { collectCues as timelineCuesEntry } from '../src/timeline/cues.js';

assert.equal(commonCuesEntry, collectCues);
assert.equal(timelineCuesEntry, collectCues);

function repairChecksum(bytes: Buffer): Buffer {
  const body = bytes.subarray(0, -32);
  return Buffer.concat([body, hash(body)]);
}

function request(...args: string[]) {
  const result = spawnSync(process.execPath, ['dist/src/main.js', ...args], { encoding: 'utf8', timeout: 8000 });
  if (result.error) {
    throw result.error;
  }
  const text = result.status === 1 ? result.stderr : result.stdout;
  return { status: result.status, stderr: result.stderr, body: JSON.parse(text) as Record<string, any> };
}

async function cliWork(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'lantern-cues-'));
  t.after(async () => {
    await rm(home, { recursive: true, force: true });
  });
  const room = join(home, 'venue.json');
  await writeFile(room, JSON.stringify(venue));
  const kept = join(home, 'kept.cue');
  const paper = join(home, 'paper.cue');
  const thread = join(home, 'thread.cue');
  const report = join(home, 'report.json');
  await writeFile(kept, packet(bridgeKept));
  await writeFile(paper, packet(sharedBootPaper));
  await writeFile(thread, packet(sharedBootThread));
  return { home, room, kept, paper, thread, report };
}

test('cue packets round-trip and cue-less packets keep the original shape', () => {
  const bytes = packet(sharedBootPaper);
  const decoded = decodeScore(bytes);
  assert.deepEqual(decoded.cues, [{ id: 'boot-flash', at: 10, fixture: 'arch', colour: 0, level: 63 }]);
  assert.deepEqual(encodeScore(decoded), bytes);
  const plain = packet(bridgeKept);
  assert.equal('cues' in decodeScore(plain), false);
  // The optional section is absent entirely: the final body byte is the last
  // packed run byte, exactly as in the frozen v1 layout.
  assert.equal(plain.length, encodeScore(decodeScore(plain)).length);
});

test('JSON scripts accept canonical and alias cue fields with strict validation', () => {
  const canonical = packScript({
    edition: 'walk-v1', title: 'json-cue', producer: 'paper',
    palette: { white: '#FFFFFF' },
    tracks: [{ fixture: 'arch', label: 'bed', start: 0, mode: 'add',
      segments: [{ ticks: 8, colour: 'white', level: 4 }] }],
    cues: [{ id: 'boot-flash', at: 10, fixture: 'arch', colour: 'white', level: 63 }],
  });
  assert.deepEqual(decodeScore(canonical).cues,
    [{ id: 'boot-flash', at: 10, fixture: 'arch', colour: 0, level: 63 }]);
  const aliased = packScript({
    edition: 'walk-v1', title: 'json-cue-alias', producer: 'paper',
    palette: { white: '#FFFFFF' },
    tracks: [{ fixture: 'arch', label: 'bed', start: 0, mode: 'add',
      segments: [{ ticks: 8, colour: 'white', level: 4 }] }],
    prompts: [{ name: 'boot-flash', tick: 10, device: 'arch', color: 'white', brightness: 63 }],
  });
  assert.deepEqual(decodeScore(aliased).cues,
    [{ id: 'boot-flash', at: 10, fixture: 'arch', colour: 0, level: 63 }]);
  assert.throws(() => packScript({
    edition: 'walk-v1', title: 'bad', producer: 'paper', palette: { w: '#FFFFFF' },
    tracks: [{ fixture: 'arch', label: 't', start: 0, mode: 'add',
      segments: [{ ticks: 1, colour: 'w', level: 1 }] }],
    cues: [{ id: 'boot', at: 1, fixture: 'arch', colour: 'nope', level: 63 }],
  }), /unknown colour nope/);
  assert.throws(() => packScript({
    edition: 'walk-v1', title: 'bad', producer: 'paper', palette: { w: '#FFFFFF' },
    tracks: [{ fixture: 'arch', label: 't', start: 0, mode: 'add',
      segments: [{ ticks: 1, colour: 'w', level: 1 }] }],
    cues: [{ id: 'boot', at: 1, fixture: 'arch', colour: 'w', level: 64 }],
  }), /cue brightness/);
  assert.throws(() => packScript({
    edition: 'walk-v1', title: 'bad', producer: 'paper', palette: { w: '#FFFFFF' },
    tracks: [{ fixture: 'arch', label: 't', start: 0, mode: 'add',
      segments: [{ ticks: 1, colour: 'w', level: 1 }] }],
    cues: [{ id: 'Bad Cue', at: 1, fixture: 'arch', colour: 'w', level: 1 }],
  }), /cue id must be a lower-case identifier/);
  assert.throws(() => packScript({
    edition: 'walk-v1', title: 'bad', producer: 'paper', palette: { w: '#FFFFFF' },
    tracks: [{ fixture: 'arch', label: 't', start: 0, mode: 'add',
      segments: [{ ticks: 1, colour: 'w', level: 1 }] }],
    cues: [{ id: 'boot', at: 1, fixture: 'arch', colour: 'w', level: 1, surprise: true }],
  }), /unsupported fields/);
});

test('hand-built score literals with alternate cue field names normalize at the boundary', () => {
  const alt: Score = {
    edition: 'walk-v1', title: 'alt-cue', producer: 'paper', palette: [[255, 255, 255]],
    tracks: [{ fixture: 'arch', label: 'bed', start: 0, mode: 'add',
      runs: [{ duration: 5, colour: 0, level: 1 }] }],
    cues: [{ name: 'boot-flash', tick: 7, device: 'arch', color: 0, brightness: 63 }],
  } as Score;
  const decoded = decodeScore(encodeScore(alt));
  assert.deepEqual(decoded.cues, [{ id: 'boot-flash', at: 7, fixture: 'arch', colour: 0, level: 63 }]);
  const report = rehearse(venue, [encodeScore(alt)]);
  assert.equal(report.cues[0]?.tick, 7);
  assert.equal(report.cues[0]?.name, 'boot-flash');
  assert.deepEqual(collectCues(venue, [alt], []).map(row => [row.id, row.at]), [['boot-flash', 7]]);
});

test('multiple sources declaring the same common cue collapse to one unique record', () => {
  const full = rehearse(venue, cueFull.map(packet));
  assert.equal(full.cues.length, 1);
  const flash = full.cues[0]!;
  assert.equal(flash.key, 'boot-flash@10#arch');
  assert.equal(flash.id, 'boot-flash');
  assert.equal(flash.at, 10);
  assert.equal(flash.fixture, 'arch');
  assert.equal(flash.zone, 'bridge');
  assert.equal(flash.circuit, 'north');
  assert.deepEqual(flash.colour, [255, 255, 255]);
  assert.equal(flash.sourceCount, 2);
  assert.deepEqual(flash.sources, ['paper/bridge-boot-paper', 'thread/bridge-boot-thread']);
  assert.equal(flash.flashAmount, 175);
  assert.ok(Math.abs(flash.persistentAmount - 86.6667) < 0.001);
  assert.ok(Math.abs(flash.peakAmount - 261.6667) < 0.001);
  assert.equal(flash.state, 'blocked');
  // Report aliases expose the same registry.
  assert.equal(full.commonCues, full.cues);
  assert.equal(full.flashes, full.cues);
  // Reordering and exact retransmission cannot duplicate the occurrence/source.
  const reordered = rehearse(venue, [
    packet(sharedBootThread), packet(bridgeKept), packet(sharedBootPaper),
    packet(sharedBootThread), packet(sharedBootPaper),
  ]);
  assert.deepEqual(reordered.cues, full.cues);
});

test('the flash survives one source withdrawal and vanishes after the last source exits', () => {
  const afterPaper = rehearse(venue, cueAfterPaperWithdrawn.map(packet));
  assert.equal(afterPaper.cues.length, 1);
  assert.equal(afterPaper.cues[0]!.sourceCount, 1);
  assert.deepEqual(afterPaper.cues[0]!.sources, ['thread/bridge-boot-thread']);
  assert.equal(afterPaper.cues[0]!.state, 'blocked');

  const lastGone = rehearse(venue, cueLastSourceGone.map(packet));
  assert.deepEqual(lastGone.cues, []);
  const frame = viewAt(lastGone, 10, 'bridge');
  assert.deepEqual(frame.cues, []);
  // The old program is still fully reviewable at the boundary.
  assert.deepEqual(frame.lamps[0]!.fixture, 'arch');
  assert.deepEqual(frame.lamps[0]!.colour, [0, 76, 162]);
  assert.deepEqual(frame.lamps[0]!.tracks, ['paper/bridge-kept/kept-arch']);
  const audit = compareRehearsals(
    rehearse(venue, cueFull.map(packet)), lastGone,
  );
  assert.deepEqual(audit.cues.map(row => [row.kind, row.id]), [['removed', 'boot-flash']]);
  assert.deepEqual(audit.cues[0]!.beforeSources,
    ['paper/bridge-boot-paper', 'thread/bridge-boot-thread']);
  assert.deepEqual(audit.cues[0]!.afterSources, []);
});

test('the cue sits at the segment boundary and is only visible at that beat', () => {
  const report = rehearse(venue, cueAfterPaperWithdrawn.map(packet));
  const before = viewAt(report, 9, 'bridge');
  const atBoundary = viewAt(report, 10, 'bridge');
  const after = viewAt(report, 11, 'bridge');
  assert.equal(before.cues.length, 0);
  assert.equal(atBoundary.cues.length, 1);
  assert.equal(atBoundary.cues[0]!.at, 10);
  assert.equal(after.cues.length, 0);
  // Zone filtering hides the cue outside its zone.
  assert.equal(viewAt(report, 10, 'plaza').cues.length, 0);
  assert.equal(viewAt(report, 10).cues.length, 1);
});

test('instantaneous cues never change lit duration, coverage or contribution tallies', () => {
  const hold: Score = {
    edition: 'walk-v1', title: 'hold', producer: 'paper',
    palette: [[255, 120, 0], [255, 255, 255]],
    tracks: [{ fixture: 'arch', label: 'hold', start: 0, mode: 'add',
      runs: [{ duration: 20, colour: 0, level: 40 }] }],
  };
  // Same identity and tracks; only the instantaneous cue section is added.
  const withCue: Score = {
    ...hold,
    cues: [{ id: 'ping', at: 5, fixture: 'steps', colour: 1, level: 63 }],
  };
  const plain = rehearse(venue, [packet(hold)]);
  const cued = rehearse(venue, [packet(withCue)]);
  assert.equal(cued.cues.length, 1);
  assert.equal(cued.cues[0]!.fixture, 'steps');
  assert.equal(cued.cues[0]!.zone, 'plaza');
  assert.equal(cued.cues[0]!.peakAmount, 130);
  assert.equal(cued.cues[0]!.state, 'blocked');
  assert.deepEqual(cued.lamps, plain.lamps);
  assert.deepEqual(cued.load, plain.load);
  assert.deepEqual(summarizeZones(cued), summarizeZones(plain));
  assert.deepEqual(summarizeContributions(cued), summarizeContributions(plain));
  assert.deepEqual(summarizeContributions(cued)
    .find(row => row.score === 'paper/hold'), {
    score: 'paper/hold', fixtures: ['arch'], zones: ['bridge'],
    exclusiveTicks: 20, sharedTicks: 0, darkTicks: 0,
  });
  const evidence = isolateEvidence(cued, { from: 0, to: 20 }, []);
  assert.deepEqual(evidence.cues.map(row => row.key), ['ping@5#steps']);
  const clipped = isolateEvidence(cued, { from: 6, to: 20 }, []);
  assert.deepEqual(clipped.cues, []);
  // The composed timeline itself is untouched by cue declarations.
  const admittedCued = admit(parseVenue(venue), [decodeScore(packet(withCue))]);
  const admittedPlain = admit(parseVenue(venue), [decodeScore(packet(hold))]);
  assert.deepEqual(compose(admittedCued), compose(admittedPlain));
});

test('cue attribution is exact and bad or unclear declarations are rejected, never guessed', () => {
  const ghost: Score = {
    ...sharedBootPaper, title: 'ghost-cue',
    cues: [{ id: 'boot-flash', at: 10, fixture: 'ghost-lamp', colour: 0, level: 63 }],
  };
  assert.throws(() => rehearse(venue, [packet(ghost)]), /unknown fixture ghost-lamp/);

  const denied: Score = {
    edition: 'walk-v1', title: 'denied-cue', producer: 'thread',
    palette: [[255, 255, 255]],
    tracks: [{ fixture: 'tree', label: 'bed', start: 0, mode: 'add',
      runs: [{ duration: 10, colour: 0, level: 1 }] }],
    cues: [{ id: 'boot-flash', at: 5, fixture: 'rail', colour: 0, level: 63 }],
  };
  assert.throws(() => rehearse(venue, [packet(denied)]),
    /group thread cannot declare common cue boot-flash on fixture rail/);

  const redThread: Score = {
    ...sharedBootThread,
    palette: [[255, 0, 0]],
    cues: [{ id: 'boot-flash', at: 10, fixture: 'arch', colour: 0, level: 63 }],
  };
  assert.throws(() => rehearse(venue, [packet(sharedBootPaper), packet(redThread)]),
    /conflicting flash payloads/);

  // A repaired-checksum packet with an out-of-range cue palette index is a
  // structural cue error rather than a guessed contribution.
  const cueBytes = packet(sharedBootPaper);
  const cursor = new Cursor(cueBytes);
  cursor.take(4); cursor.u8(); cursor.u8(); const bodyLength = cursor.u32();
  const body = cursor.sub(bodyLength);
  body.id('edition'); body.id('title'); body.id('producer');
  const paletteCount = body.u8();
  for (let i = 0; i < paletteCount; i += 1) { body.u8(); body.u8(); body.u8(); }
  const trackCount = body.u8();
  for (let i = 0; i < trackCount; i += 1) { const size = body.u16(); body.sub(size); }
  assert.equal(body.u8(), 0x43); // cue section tag
  body.u8(); // cue count
  body.id('cue id');
  body.u24();
  body.id('cue fixture');
  const colourPosition = body.position;
  const tampered = Buffer.from(cueBytes);
  tampered[colourPosition] = 0x0f;
  assert.throws(() => decodeScore(repairChecksum(tampered)), /cue palette index/);

  // An unrepaired corruption in the cue tail fails the envelope checksum.
  const corrupted = Buffer.from(cueBytes);
  corrupted[corrupted.length - 40] ^= 0x01;
  assert.throws(() => decodeScore(corrupted), /checksum/);
});

test('diffCues reports added and source-changed registries deterministically', () => {
  const full = rehearse(venue, cueFull.map(packet));
  const one = rehearse(venue, cueAfterPaperWithdrawn.map(packet));
  const none = rehearse(venue, cueLastSourceGone.map(packet));
  const shrink = compareRehearsals(full, one);
  assert.equal(shrink.cues[0]!.kind, 'source-changed');
  assert.deepEqual(shrink.cues[0]!.beforeSources,
    ['paper/bridge-boot-paper', 'thread/bridge-boot-thread']);
  assert.deepEqual(shrink.cues[0]!.afterSources, ['thread/bridge-boot-thread']);
  const gone = compareRehearsals(one, none);
  assert.equal(gone.cues[0]!.kind, 'removed');
  const back = compareRehearsals(none, one);
  assert.equal(back.cues[0]!.kind, 'added');
  assert.deepEqual(back.cues[0]!.afterSources, ['thread/bridge-boot-thread']);
  // Direct function entry point agrees with the report pipeline.
  const decodedFull = cueFull.map(packet).map(decodeScore);
  assert.deepEqual(collectCues(parseVenue(venue), decodedFull, full.lamps), full.cues);
});

test('CLI cues command exposes the unique result and survives withdrawal workflows', async t => {
  const { room, kept, paper, thread, report, home } = await cliWork(t);
  const full = request('cues', room, kept, paper, thread);
  assert.equal(full.status, 0, full.stderr);
  assert.equal(full.body.cues.length, 1);
  assert.equal(full.body.cues[0].sourceCount, 2);
  assert.deepEqual(full.body.cues[0].sources,
    ['paper/bridge-boot-paper', 'thread/bridge-boot-thread']);
  assert.equal(full.body.summary.shared, 1);

  const stillThere = request('cues', room, '10', 'bridge', kept, thread);
  assert.equal(stillThere.status, 0);
  assert.equal(stillThere.body.tick, 10);
  assert.equal(stillThere.body.zone, 'bridge');
  assert.equal(stillThere.body.cues.length, 1);
  assert.deepEqual(stillThere.body.cues[0].sources, ['thread/bridge-boot-thread']);

  const gone = request('cues', room, kept);
  assert.equal(gone.status, 0);
  assert.deepEqual(gone.body.cues, []);

  const preview = request('frame', room, '10', 'bridge', kept, paper, thread);
  assert.equal(preview.status, 0);
  assert.equal(preview.body.cues.length, 1);
  assert.deepEqual(preview.body.cues[0].sources,
    ['paper/bridge-boot-paper', 'thread/bridge-boot-thread']);

  const switchReport = request('compare', room, kept, paper, thread, '--', kept);
  assert.equal(switchReport.status, 0);
  assert.deepEqual(switchReport.body.cues.map((row: any) => row.kind), ['removed']);

  const audited = request('audit', room, report, kept, paper, thread);
  assert.equal(audited.status, 0, audited.stderr);
  const saved = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(saved.cues.length, 1);
  assert.equal(saved.cues[0].state, 'blocked');

  const broken = join(home, 'broken.cue');
  await writeFile(broken, packet(sharedBootThread).subarray(0, -5));
  const rejected = request('cues', room, kept, broken);
  assert.equal(rejected.status, 1);
  assert.equal(rejected.body.kind, 'invalid');
  assert.match(rejected.body.error, /length|checksum|body/);
});
