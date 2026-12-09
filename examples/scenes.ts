import { encodeScore, type Score } from '../src/file/score.js';
import type { Venue } from '../src/fixture/venue.js';

export const venue: Venue = {
  edition:'walk-v1',
  circuits:[
    { id:'north', soft:100, hard:140 },
    { id:'square', soft:60, hard:100 },
  ],
  fixtures:[
    { id:'arch', zone:'bridge', circuit:'north', channels:[90,75,10],blend:true,groups:['paper','thread'] },
    { id:'rail', zone:'bridge', circuit:'north', channels:[60,65,15],blend:false,groups:['paper'] },
    { id:'tree', zone:'plaza', circuit:'square', channels:[40,65,25],blend:true,groups:['thread'] },
    { id:'steps', zone:'plaza', circuit:'square', channels:[40,60,30],blend:true,groups:['paper','thread'] },
  ],
};
export const opening: Score = {
  edition:'walk-v1',
  title:'opening',
  producer:'paper',
  palette:[[255,0,0],[0,255,0],[0,0,255]],
  tracks:[
    { fixture:'arch',label:'glow',start:0,mode:'add',runs:[
      { duration:10,colour:0,level:63 }, { duration:5,colour:0,level:0 },
      { duration:5,colour:1,level:63 },
    ] },
    { fixture:'rail',label:'edge',start:5,mode:'exclusive',runs:[
      { duration:10,colour:0,level:63 }, { duration:5,colour:1,level:63 },
    ] },
  ],
};
export const interlude: Score = {
  edition:'walk-v1',
  title:'weave',
  producer:'thread',
  palette:[[0,0,255],[0,255,0],[255,0,0]],
  tracks:[
    { fixture:'arch',label:'accents',start:7,mode:'add',runs:[{ duration:3,colour:1,level:63 }] },
    { fixture:'tree',label:'branches',start:10,mode:'add',runs:[{ duration:10,colour:1,level:63 }] },
  ],
};
export function packet(score: Score = opening): Buffer {
  return encodeScore(structuredClone(score));
}

/*
 * Common-cue rehearsal scenario for pq-20261209-004-007.
 *
 * The bridge zone keeps continuously lit segments in `bridgeKept` (the old
 * program that stays reviewable after the switch). Two different groups each
 * declare the SAME common cue `boot-flash` at tick 10 on `arch` - exactly the
 * beat where the arch drift track ends its warm segment and starts the cool
 * one. The two declarations collapse to one reviewed flash with two sources.
 * Withdrawing the paper bridge program leaves one source and the flash;
 * withdrawing the last (thread) source removes it entirely.
 */
export const bridgeKept: Score = {
  edition: 'walk-v1',
  title: 'bridge-kept',
  producer: 'paper',
  palette: [[255, 120, 0], [0, 120, 255]],
  tracks: [
    {
      fixture: 'arch', label: 'kept-arch', start: 0, mode: 'add', runs: [
        { duration: 10, colour: 0, level: 40 },
        { duration: 10, colour: 1, level: 40 },
      ],
    },
    {
      fixture: 'rail', label: 'kept-rail', start: 0, mode: 'exclusive',
      runs: [{ duration: 20, colour: 0, level: 25 }],
    },
  ],
};

/** Paper group's bridge-side program: one source of the shared boot cue. */
export const sharedBootPaper: Score = {
  edition: 'walk-v1',
  title: 'bridge-boot-paper',
  producer: 'paper',
  palette: [[255, 255, 255]],
  tracks: [
    {
      fixture: 'arch', label: 'boot-paper-bed', start: 0, mode: 'add',
      runs: [{ duration: 20, colour: 0, level: 8 }],
    },
  ],
  cues: [
    { id: 'boot-flash', at: 10, fixture: 'arch', colour: 0, level: 63 },
  ],
};

/** Thread group's program: the other source of the same common boot cue. */
export const sharedBootThread: Score = {
  edition: 'walk-v1',
  title: 'bridge-boot-thread',
  producer: 'thread',
  palette: [[255, 255, 255]],
  tracks: [
    {
      fixture: 'tree', label: 'boot-thread-bed', start: 0, mode: 'add',
      runs: [{ duration: 20, colour: 0, level: 12 }],
    },
  ],
  cues: [
    { id: 'boot-flash', at: 10, fixture: 'arch', colour: 0, level: 63 },
  ],
};

/** The full switch set: old bridge program plus both cue sources. */
export const cueFull: Score[] = [bridgeKept, sharedBootPaper, sharedBootThread];
/** After the paper bridge program is withdrawn: the mystery flash persists. */
export const cueAfterPaperWithdrawn: Score[] = [bridgeKept, sharedBootThread];
/** After the last cue source exits: only the reviewable old program remains. */
export const cueLastSourceGone: Score[] = [bridgeKept];
