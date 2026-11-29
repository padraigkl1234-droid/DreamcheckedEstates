// Proves the Fire Panel's Firestore rules against the emulator:
//   1. a team can only read and write its own panel's log;
//   2. viewers can see it but not log to it, and a report can't be filed in
//      someone else's name;
//   3. reports are checked for shape (type, points, a zone on a
//      disablement, a target on an enable, not dated in the future);
//   4. a report can be edited by whoever filed it or a commander, every edit
//      is added to its history and that history can't be rewritten; it can
//      be taken back by whoever filed it for 15 minutes, a commander any time.
//
// Run with `npm test` (starts the Firestore emulator for the run).

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, setLogLevel, updateDoc, where } from 'firebase/firestore';

setLogLevel('silent');

const A = 'dreamland';
const B = 'otherSite';
const MIN = 60_000;

let env: RulesTestEnvironment;

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-invictus',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

/** A well-formed report, filed by `uid` for `teamId`, overridable field by
 *  field. An override of `undefined` removes the field: the SDK would
 *  otherwise reject it client-side, and a test expecting a denial would then
 *  pass for the wrong reason. */
function report(uid: string, teamId: string, over: Record<string, unknown> = {}) {
  const now = Date.now();
  const r: Record<string, unknown> = { teamId, type: 'fault', at: now - MIN, points: 10, zone: 'Zone 3', createdAt: now, createdBy: uid, createdByName: uid, ...over };
  for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
  return r;
}

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const users: [string, string, string?][] = [
      ['controller', A],
      ['controller2', A],
      ['viewer', A, 'viewer'],
      ['commander', A, 'commander'],
      ['outsider', B],
      ['outsiderCommander', B, 'commander'],
    ];
    for (const [uid, teamId, rank] of users) {
      await setDoc(doc(db, 'users', uid), { name: uid, teamId, ...(rank ? { rank } : {}) });
    }
    const now = Date.now();
    // Logged a moment ago: still inside its filer's 15 minutes.
    await setDoc(doc(db, 'firePanelEvents', 'fresh'), report('controller', A, { createdAt: now - 2 * MIN }));
    // Logged 20 minutes ago: only a commander can remove it now.
    await setDoc(doc(db, 'firePanelEvents', 'old'), report('controller', A, { createdAt: now - 20 * MIN }));
    await setDoc(doc(db, 'firePanelEvents', 'theirs'), report('outsider', B));
  });
});

const as = (uid: string) => env.authenticatedContext(uid).firestore();

describe('fire panel: team isolation', () => {
  it("a controller reads their own team's log", async () => {
    await assertSucceeds(getDocs(query(collection(as('controller'), 'firePanelEvents'), where('teamId', '==', A))));
    await assertSucceeds(getDoc(doc(as('viewer'), 'firePanelEvents', 'fresh')));
  });

  it("another team can neither read nor write it", async () => {
    await assertFails(getDoc(doc(as('outsider'), 'firePanelEvents', 'fresh')));
    await assertFails(getDocs(query(collection(as('outsider'), 'firePanelEvents'), where('teamId', '==', A))));
    await assertFails(setDoc(doc(as('outsider'), 'firePanelEvents', 'x'), report('outsider', A)));
    await assertFails(deleteDoc(doc(as('outsiderCommander'), 'firePanelEvents', 'old')));
    await assertFails(getDoc(doc(as('controller'), 'firePanelEvents', 'theirs')));
  });

  it('a signed-out visitor sees nothing', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'firePanelEvents', 'fresh')));
  });
});

describe('fire panel: who can log', () => {
  it('a controller logs each kind of change', async () => {
    const db = as('controller');
    await assertSucceeds(setDoc(doc(db, 'firePanelEvents', 'f1'), report('controller', A, { type: 'fire', points: 30 })));
    await assertSucceeds(setDoc(doc(db, 'firePanelEvents', 'f2'), report('controller', A, { type: 'fault', points: 10, zone: undefined })));
    await assertSucceeds(setDoc(doc(db, 'firePanelEvents', 'f3'), report('controller', A, { type: 'disablement', points: 15 })));
    await assertSucceeds(setDoc(doc(db, 'firePanelEvents', 'f4'), report('controller', A, { type: 'enable', points: 0, enables: 'f3' })));
  });

  it('a viewer cannot log', async () => {
    await assertFails(setDoc(doc(as('viewer'), 'firePanelEvents', 'v'), report('viewer', A)));
  });

  it("nobody can log in someone else's name", async () => {
    await assertFails(setDoc(doc(as('controller'), 'firePanelEvents', 'x'), report('controller2', A)));
  });
});

describe('fire panel: report shape', () => {
  const tryWith = (over: Record<string, unknown>) =>
    setDoc(doc(as('controller'), 'firePanelEvents', `s-${Math.random()}`), report('controller', A, over));

  it('rejects an unknown type', async () => {
    await assertFails(tryWith({ type: 'evacuation' }));
  });
  it('rejects points outside 0–100 or not a number', async () => {
    await assertFails(tryWith({ points: 101 }));
    await assertFails(tryWith({ points: -5 }));
    await assertFails(tryWith({ points: '10' }));
  });
  it('rejects an event dated in the future', async () => {
    await assertFails(tryWith({ at: Date.now() + 10 * MIN }));
  });
  it('a disablement needs its zone', async () => {
    await assertFails(tryWith({ type: 'disablement', points: 15, zone: undefined }));
  });
  it('an enable needs the disablement it closes', async () => {
    await assertFails(tryWith({ type: 'enable', points: 0 }));
  });
});

describe('fire panel: new entry types and details', () => {
  const tryWith = (over: Record<string, unknown>) =>
    setDoc(doc(as('controller'), 'firePanelEvents', `n-${Math.random()}`), report('controller', A, over));
  const edit = (uid: string) => [{ at: Date.now(), by: uid, byName: uid, changes: ['Cover: (none) → Fire patrols'] }];
  const seedDisablement = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'firePanelEvents', 'dis'), report('controller', A, { type: 'disablement', points: 5, zone: 'Food Court' }));
    });

  it('logs fixes, updates, event mode and tests, each linked or named', async () => {
    await assertSucceeds(tryWith({ type: 'fault', points: 3, untilFixed: true }));
    await assertSucceeds(tryWith({ type: 'fixed', points: 0, fixes: 'old' }));
    await assertSucceeds(tryWith({ type: 'faultUpdate', points: 0, updates: 'old', note: 'Part ordered' }));
    await assertSucceeds(tryWith({ type: 'event', points: 0, zone: 'Whole panel', eventName: 'Gig', eventModeEndsAt: Date.now() + 3600e3 }));
    await assertSucceeds(tryWith({ type: 'eventEnd', points: 0, ends: 'x' }));
    await assertSucceeds(tryWith({ type: 'test', points: 0, callPointRef: 'MCP 4', testResult: 'pass' }));
    await assertFails(tryWith({ type: 'fixed', points: 0 }));
    await assertFails(tryWith({ type: 'faultUpdate', points: 0 }));
    await assertFails(tryWith({ type: 'eventEnd', points: 0 }));
    await assertFails(tryWith({ type: 'test', points: 0, testResult: 'pass' }));
  });

  it('a disablement or fire carries its details, in the right shape', async () => {
    await assertSucceeds(
      tryWith({ type: 'disablement', points: 5, disablementScope: 'part', coverMeasures: ['patrol'], plannedReenableAt: Date.now() + 1e6, authorisedBy: 'Duty manager', contractorNotified: true, contractorName: 'Acme', jobReference: 'J1' })
    );
    await assertSucceeds(tryWith({ type: 'fire', points: 5, outcome: 'falseHaze', evacuation: 'zone', fireServiceAttended: false }));
    await assertFails(tryWith({ type: 'disablement', points: 5, disablementScope: 'some' }));
    await assertFails(tryWith({ type: 'fire', points: 5, outcome: 'maybe' }));
    await assertFails(tryWith({ type: 'fire', points: 5, evacuation: 'everyone' }));
    await assertFails(tryWith({ type: 'test', points: 0, callPointRef: 'MCP 1', testResult: 'meh' }));
    await assertFails(tryWith({ coverMeasures: 'patrol' }));
  });

  it('anyone on the team but a viewer can record cover, and only cover', async () => {
    await seedDisablement();
    await assertSucceeds(updateDoc(doc(as('controller2'), 'firePanelEvents', 'dis'), { coverMeasures: ['patrol', 'watch'], edits: edit('controller2') }));
    await assertFails(updateDoc(doc(as('controller2'), 'firePanelEvents', 'dis'), { coverMeasures: ['patrol'], note: 'sneaky', edits: [...edit('controller2'), ...edit('controller2')] }));
    await assertFails(updateDoc(doc(as('viewer'), 'firePanelEvents', 'dis'), { coverMeasures: ['patrol'], edits: edit('viewer') }));
    await assertFails(updateDoc(doc(as('outsider'), 'firePanelEvents', 'dis'), { coverMeasures: ['patrol'], edits: edit('outsider') }));
    await assertFails(updateDoc(doc(as('controller2'), 'firePanelEvents', 'dis'), { coverMeasures: ['patrol'] }));
    // Only on a disablement.
    await assertFails(updateDoc(doc(as('controller2'), 'firePanelEvents', 'old'), { coverMeasures: ['patrol'], edits: edit('controller2') }));
  });

  it('the filer can edit the new details, still checked and recorded', async () => {
    await assertSucceeds(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { contractorName: 'Acme', untilFixed: true, edits: edit('controller') }));
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'fresh'), { outcome: 'maybe', edits: edit('controller') }));
  });
});

describe('fire panel: edits keep their history, and a short undo', () => {
  const edit = (uid: string, n = 1) => Array.from({ length: n }, (_, i) => ({ at: Date.now() + i, by: uid, byName: uid, changes: ['Notes: (none) → "x"'] }));

  it('the filer can edit their report, any time, with an entry in its history', async () => {
    await assertSucceeds(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'corrected', edits: edit('controller') }));
  });

  it('a commander can edit anyone\'s', async () => {
    await assertSucceeds(updateDoc(doc(as('commander'), 'firePanelEvents', 'old'), { zone: 'Elsewhere', edits: edit('commander') }));
  });

  it('nobody else can, nor another team, nor a viewer', async () => {
    await assertFails(updateDoc(doc(as('controller2'), 'firePanelEvents', 'old'), { note: 'x', edits: edit('controller2') }));
    await assertFails(updateDoc(doc(as('outsiderCommander'), 'firePanelEvents', 'old'), { note: 'x', edits: edit('outsiderCommander') }));
    await assertFails(updateDoc(doc(as('viewer'), 'firePanelEvents', 'old'), { note: 'x', edits: edit('viewer') }));
  });

  it('an edit must record itself, signed by the editor', async () => {
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'no history' }));
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'x', edits: edit('commander') }));
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'x', edits: edit('controller', 2) }));
  });

  it('earlier history can never be rewritten or dropped', async () => {
    const first = edit('controller');
    await assertSucceeds(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'one', edits: first }));
    const forged = [{ ...first[0], changes: ['nothing to see'] }, ...edit('controller')];
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'two', edits: forged }));
    await assertSucceeds(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { note: 'two', edits: [...first, ...edit('controller')] }));
  });

  it('the type can change only within its family', async () => {
    await assertSucceeds(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { type: 'fire', edits: edit('controller') }));
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'fresh'), { type: 'disablement', edits: edit('controller') }));
  });

  it('who filed it, when, and for which team can never change', async () => {
    await assertFails(updateDoc(doc(as('commander'), 'firePanelEvents', 'old'), { createdBy: 'commander', edits: edit('commander') }));
    await assertFails(updateDoc(doc(as('commander'), 'firePanelEvents', 'old'), { createdAt: 1, edits: edit('commander') }));
    await assertFails(updateDoc(doc(as('commander'), 'firePanelEvents', 'old'), { teamId: 'otherSite', edits: edit('commander') }));
  });

  it('an edit cannot date it in the future', async () => {
    await assertFails(updateDoc(doc(as('controller'), 'firePanelEvents', 'old'), { at: Date.now() + 10 * MIN, edits: edit('controller') }));
  });

  it('the filer can take it back within 15 minutes', async () => {
    await assertSucceeds(deleteDoc(doc(as('controller'), 'firePanelEvents', 'fresh')));
  });

  it('but not after', async () => {
    await assertFails(deleteDoc(doc(as('controller'), 'firePanelEvents', 'old')));
  });

  it("another controller can't remove it, even inside the window", async () => {
    await assertFails(deleteDoc(doc(as('controller2'), 'firePanelEvents', 'fresh')));
  });

  it('a commander can remove it at any time', async () => {
    await assertSucceeds(deleteDoc(doc(as('commander'), 'firePanelEvents', 'old')));
  });
});
