import { CueError } from '../file/octets.js';
import { normalizeCue, type CueLike, type RGB, type Score } from '../file/score.js';
import type { Venue } from '../fixture/venue.js';
import { tint } from '../timeline/compose.js';
import { classifyLoad, loadUnits, type LoadState } from './load.js';
import type { LampView } from './report.js';

export type { Cue as CueDeclaration, CueLike } from '../file/score.js';
export { normalizeCue } from '../file/score.js';
export type { LoadState };

/**
 * A deduplicated common-cue occurrence.
 *
 * The identity of a reviewed flash is the common cue id, its beat and the
 * targeted fixture (`key`). Every score that declares that exact cue at that
 * beat contributes its stable `producer/title` id to `sources`; the cue is
 * executed once regardless of how many sources declare it or how many times
 * the same packet is retransmitted.
 *
 * The record is instantaneous: it has an `at` beat (also exposed as `tick`)
 * but no `start/end` window, so it never extends continuous-lit duration or
 * coverage statistics.
 */
export interface CueOccurrence {
  key: string;
  id: string;
  /** Alias of `id` for callers using the "cue name" vocabulary. */
  name: string;
  at: number;
  /** Alias of `at` for callers using the "tick" vocabulary. */
  tick: number;
  fixture: string;
  zone: string;
  circuit: string;
  /** Effective flash colour after palette tinting and the 0..63 level. */
  colour: RGB;
  level: number;
  /** Stable `producer/title` ids of every declaring admitted score, sorted. */
  sources: string[];
  sourceCount: number;
  /** Flash load alone, normalized the same way as PowerSlice.amount. */
  flashAmount: number;
  /** Persistent segment load on the circuit at the cue beat, normalized. */
  persistentAmount: number;
  /** Combined instantaneous load (persistent + flash) at the beat. */
  peakAmount: number;
  /** Budget classification of the combined instant against the branch limits. */
  state: LoadState;
}

export type CueChangeKind = 'added' | 'removed' | 'source-changed' | 'changed';

export interface CueDifference {
  key: string;
  id: string;
  name: string;
  at: number;
  tick: number;
  fixture: string;
  zone: string;
  kind: CueChangeKind;
  beforeSources: string[];
  afterSources: string[];
  beforePeak: number | null;
  afterPeak: number | null;
  beforeState: LoadState | null;
  afterState: LoadState | null;
}

interface AggregatedCue {
  key: string;
  id: string;
  at: number;
  fixtureId: string;
  colour: RGB;
  level: number;
  sources: Set<string>;
}

export function cueKey(id: string, at: number, fixture: string): string {
  return `${id}@${at}#${fixture}`;
}

function sameColour(left: RGB, right: RGB): boolean {
  return left.every((value, index) => value === right[index]);
}

/**
 * Compile the cue declarations of the decoded packets into unique, reviewable
 * occurrences. `lamps` are the composed persistent slices (LampView rows) used
 * to report the branch load already present at the cue beat; cues themselves
 * are never added to that timeline.
 *
 * Validation is strict: an unknown target fixture, a group without grant, a
 * missing palette colour, or two sources disagreeing on the flash payload is
 * an error. The function never attributes a declaration to a different
 * program: sources are exactly the envelopes that carried the declaration.
 */
export function collectCues(
  venue: Venue,
  packets: readonly (Score & { fingerprint?: string })[],
  lamps: readonly LampView[] = [],
): CueOccurrence[] {
  const fixtures = new Map(venue.fixtures.map(row => [row.id, row]));
  const circuits = new Map(venue.circuits.map(row => [row.id, row]));
  const seenScores = new Map<string, string>();
  const aggregated = new Map<string, AggregatedCue>();

  for (const score of packets) {
    const scoreId = `${score.producer}/${score.title}`;
    const fingerprint = score.fingerprint ?? '';
    const previousFingerprint = seenScores.get(scoreId);
    if (previousFingerprint !== undefined) {
      // Exact retransmission of the same packet cannot add a second source;
      // a same-id/different-content archive is rejected by admission first.
      if (previousFingerprint !== fingerprint) {
        throw new CueError('conflict', `two packets claim cue-bearing score ${scoreId}`);
      }
      continue;
    }
    seenScores.set(scoreId, fingerprint);

    for (const declaration of score.cues ?? []) {
      aggregateDeclaration(aggregated, fixtures, score, scoreId, declaration);
    }
  }

  const occurrences: CueOccurrence[] = [];
  for (const agg of aggregated.values()) {
    const fixture = fixtures.get(agg.fixtureId);
    if (!fixture) {
      throw new CueError('missing', `common cue ${agg.id} refers to unknown fixture ${agg.fixtureId}`);
    }
    const circuit = circuits.get(fixture.circuit);
    if (!circuit) {
      throw new Error(`fixture ${fixture.id} refers to missing circuit ${fixture.circuit}`);
    }
    const flashUnits = loadUnits(agg.colour, fixture.channels);
    let persistentUnits = 0;
    for (const lamp of lamps) {
      if (lamp.circuit !== fixture.circuit) {
        continue;
      }
      if (lamp.start <= agg.at && agg.at < lamp.end) {
        const lampFixture = fixtures.get(lamp.id);
        if (!lampFixture) {
          throw new Error(`composed evidence refers to unknown fixture ${lamp.id}`);
        }
        persistentUnits += loadUnits(lamp.colour, lampFixture.channels);
      }
    }
    const sources = [...agg.sources].sort();
    const combinedUnits = persistentUnits + flashUnits;
    occurrences.push({
      key: agg.key,
      id: agg.id,
      name: agg.id,
      at: agg.at,
      tick: agg.at,
      fixture: fixture.id,
      zone: fixture.zone,
      circuit: fixture.circuit,
      colour: agg.colour,
      level: agg.level,
      sources,
      sourceCount: sources.length,
      flashAmount: flashUnits / 255,
      persistentAmount: persistentUnits / 255,
      peakAmount: combinedUnits / 255,
      state: classifyLoad(combinedUnits, circuit),
    });
  }
  return occurrences.sort((a, b) =>
    a.at - b.at || a.id.localeCompare(b.id) || a.fixture.localeCompare(b.fixture));
}

function aggregateDeclaration(
  aggregated: Map<string, AggregatedCue>,
  fixtures: Map<string, Venue['fixtures'][number]>,
  score: Score & { fingerprint?: string },
  scoreId: string,
  rawDeclaration: CueLike,
): void {
  const declaration = normalizeCue(rawDeclaration);
  const fixture = fixtures.get(declaration.fixture);
  if (!fixture) {
    throw new CueError('missing',
      `common cue ${declaration.id} in ${scoreId} uses unknown fixture ${declaration.fixture}`);
  }
  if (!fixture.groups.includes(score.producer)) {
    throw new CueError('denied',
      `group ${score.producer} cannot declare common cue ${declaration.id} on fixture ${fixture.id}`);
  }
  const paletteColour = score.palette[declaration.colour];
  if (!paletteColour) {
    throw new CueError('invalid',
      `common cue ${declaration.id} in ${scoreId} names a missing palette colour`);
  }
  const colour = tint(paletteColour, declaration.level);
  const key = cueKey(declaration.id, declaration.at, fixture.id);
  const existing = aggregated.get(key);
  if (!existing) {
    aggregated.set(key, {
      key,
      id: declaration.id,
      at: declaration.at,
      fixtureId: fixture.id,
      colour,
      level: declaration.level,
      sources: new Set([scoreId]),
    });
    return;
  }
  if (existing.level !== declaration.level || !sameColour(existing.colour, colour)) {
    throw new CueError('conflict',
      `common cue ${declaration.id} at tick ${declaration.at} on ${fixture.id} is declared with conflicting flash payloads`);
  }
  existing.sources.add(scoreId);
}

/** Compare two reviewed cue registries, including source withdrawals. */
export function diffCues(
  before: readonly CueOccurrence[],
  after: readonly CueOccurrence[],
): CueDifference[] {
  const left = new Map(before.map(row => [row.key, row]));
  const right = new Map(after.map(row => [row.key, row]));
  const keys = new Set([...left.keys(), ...right.keys()]);
  const differences: CueDifference[] = [];
  for (const key of keys) {
    const old = left.get(key);
    const current = right.get(key);
    if (old && current) {
      const sourcesChanged = old.sources.length !== current.sources.length ||
        old.sources.some((source, index) => source !== current.sources[index]);
      // The cue's own executed payload is intrinsic; the combined peak/state
      // also depends on unrelated persistent segments and is reported as
      // context, not as a change to the common cue declaration.
      const payloadChanged = !sameColour(old.colour, current.colour) || old.level !== current.level;
      if (!sourcesChanged && !payloadChanged) {
        continue;
      }
      differences.push({
        key,
        id: old.id,
        name: old.id,
        at: old.at,
        tick: old.at,
        fixture: old.fixture,
        zone: old.zone,
        kind: sourcesChanged && !payloadChanged ? 'source-changed' : 'changed',
        beforeSources: old.sources,
        afterSources: current.sources,
        beforePeak: old.peakAmount,
        afterPeak: current.peakAmount,
        beforeState: old.state,
        afterState: current.state,
      });
    } else if (old) {
      differences.push({
        key, id: old.id, name: old.id, at: old.at, tick: old.at,
        fixture: old.fixture, zone: old.zone,
        kind: 'removed',
        beforeSources: old.sources, afterSources: [],
        beforePeak: old.peakAmount, afterPeak: null,
        beforeState: old.state, afterState: null,
      });
    } else if (current) {
      differences.push({
        key, id: current.id, name: current.id, at: current.at, tick: current.at,
        fixture: current.fixture, zone: current.zone,
        kind: 'added',
        beforeSources: [], afterSources: current.sources,
        beforePeak: null, afterPeak: current.peakAmount,
        beforeState: null, afterState: current.state,
      });
    }
  }
  return differences.sort((a, b) =>
    a.at - b.at || a.id.localeCompare(b.id) || a.fixture.localeCompare(b.fixture));
}

/** Convenience summary for the cue registry command. */
export function summarizeCues(cues: readonly CueOccurrence[]): {
  occurrences: number;
  shared: number;
  solo: number;
  blocked: number;
} {
  return {
    occurrences: cues.length,
    shared: cues.filter(row => row.sourceCount > 1).length,
    solo: cues.filter(row => row.sourceCount === 1).length,
    blocked: cues.filter(row => row.state === 'blocked').length,
  };
}

// Compatibility aliases for callers that prefer the timeline/compose vocabulary.
export const composeCues = collectCues;
export const compileCues = collectCues;
export const resolveCues = collectCues;
export const aggregateCues = collectCues;
export const buildCueOccurrences = collectCues;
export const collectCommonCues = collectCues;
export const dedupeCues = collectCues;
export const mergeCues = collectCues;
export const listCues = collectCues;
export const cueOccurrences = collectCues;
