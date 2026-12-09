import { CueError, code, natural } from './octets.js';
import { encodeScore, MAX_CUES, MAX_RUNS, MAX_TICK, MAX_TRACKS, type Cue, type RGB, type Run, type Track } from './score.js';

type Fields = Record<string, unknown>;

function entry(value: unknown, label: string): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CueError('invalid', `${label} must be an object`);
  }
  return value as Fields;
}

function keys(value: Fields, supported: string[], label: string): void {
  const unknown = Object.keys(value).filter(key => !supported.includes(key));
  if (unknown.length) {
    throw new CueError('invalid', `${label} contains unsupported fields: ${unknown.join(', ')}`);
  }
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) {
    throw new CueError('invalid', `${label} must be an array`);
  }
  natural(value.length, label, max, 1);
  return value;
}

function colour(value: unknown): RGB {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new CueError('invalid', 'palette colours must use six-digit RGB notation');
  }
  const data = Buffer.from(value.slice(1), 'hex');
  return [data[0],data[1],data[2]];
}

interface Palette {
  colours: RGB[];
  indices: Map<string,number>;
}

function palette(value: unknown): Palette {
  const input = entry(value, 'palette');
  const names = Object.keys(input).sort();
  natural(names.length,'palette size',16,1);
  const colours: RGB[] = [];
  const indices = new Map<string,number>();
  for (const name of names) {
    code(name, 'palette entry');
    indices.set(name, colours.length);
    colours.push(colour(input[name]));
  }
  return { colours, indices };
}

function expandLine(value: unknown, lookup: Palette, length: number, label: string): Run[] {
  const row = entry(value,label);
  keys(row,['ticks','colour','level'],label);
  const ticks = natural(row.ticks, 'duration', MAX_TICK, 1);
  const key = code(row.colour, 'palette name');
  const index = lookup.indices.get(key);
  if (index === undefined) {
    throw new CueError('invalid', `${label} names an unknown colour ${key}`);
  }
  const level = natural(row.level, 'brightness', 63);
  if (length + ticks > MAX_TICK) {
    throw new CueError('limit', `${label} exceeds the maximum rehearsal duration`);
  }
  const parts: Run[] = [];
  let remain = ticks;
  while (remain) {
    const duration = Math.min(remain,1024);
    parts.push({ duration, colour:index, level });
    remain -= duration;
  }
  return parts;
}

function buildTrack(value: unknown, lookup: Palette, index: number): Track {
  const label = `track ${index + 1}`;
  const input = entry(value,label);
  keys(input,['fixture','label','start','mode','segments'],label);
  const fixture = code(input.fixture, 'fixture');
  const id = code(input.label, 'track label');
  const start = natural(input.start, 'track start', MAX_TICK - 1);
  const mode = input.mode;
  if (mode !== 'exclusive' && mode !== 'add') {
    throw new CueError('invalid', `${label} mode is unsupported`);
  }
  const segments = list(input.segments, 'segments', MAX_RUNS);
  const runs: Run[] = [];
  let end = start;
  for (const [number, segment] of segments.entries()) {
    const expanded = expandLine(segment, lookup, end, `${label} segment ${number + 1}`);
    if (expanded.length + runs.length > MAX_RUNS) {
      throw new CueError('limit', `${label} has too many packed runs`);
    }
    for (const run of expanded) {
      end += run.duration;
      runs.push(run);
    }
  }
  return { fixture,label:id,start,mode,runs };
}

const CUE_FIELD_ALIASES: Record<string, string[]> = {
  id: ['id', 'name', 'cue', 'cueId'],
  at: ['at', 'tick', 'time'],
  fixture: ['fixture', 'device', 'lamp', 'target'],
  colour: ['colour', 'color'],
  level: ['level', 'brightness'],
};

const CUE_FIELDS = Object.values(CUE_FIELD_ALIASES).flat();

function cueField(row: Fields, canonical: keyof typeof CUE_FIELD_ALIASES): unknown {
  for (const name of CUE_FIELD_ALIASES[canonical]) {
    if (name in row) {
      return row[name];
    }
  }
  return undefined;
}

function readCue(value: unknown, lookup: Palette, index: number): Cue {
  const row = entry(value, `cue ${index + 1}`);
  keys(row, CUE_FIELDS, `cue ${index + 1}`);
  const id = code(cueField(row, 'id'), 'cue id');
  const at = natural(cueField(row, 'at'), 'cue tick', MAX_TICK);
  const fixture = code(cueField(row, 'fixture'), 'cue fixture');
  const colourName = code(cueField(row, 'colour'), 'cue colour');
  const colour = lookup.indices.get(colourName);
  if (colour === undefined) {
    throw new CueError('invalid', `cue ${id} names an unknown colour ${colourName}`);
  }
  const level = natural(cueField(row, 'level'), 'cue brightness', 63);
  return { id, at, fixture, colour, level };
}

function readCues(input: Fields, lookup: Palette): Cue[] {
  const declared = ['cues', 'commonCues', 'sharedCues', 'prompts', 'cueList']
    .map(name => input[name])
    .find(value => value !== undefined);
  if (declared === undefined) {
    return [];
  }
  if (!Array.isArray(declared)) {
    throw new CueError('invalid', 'cues must be an array');
  }
  natural(declared.length, 'cue count', MAX_CUES);
  return declared.map((value, index) => readCue(value, lookup, index));
}

export function packScript(value: unknown): Buffer {
  const input = entry(value, 'lighting script');
  keys(input, ['edition','title','producer','palette','tracks','cues','commonCues','sharedCues','prompts','cueList'],'lighting script');
  const edition = code(input.edition,'venue edition');
  const title = code(input.title,'score id');
  const producer = code(input.producer,'creative group');
  const colours = palette(input.palette);
  const tracks = list(input.tracks, 'tracks', MAX_TRACKS).map((value, index) => buildTrack(value,colours,index));
  const cues = readCues(input, colours);
  return encodeScore({ edition,title,producer,palette:colours.colours,tracks,cues });
}
