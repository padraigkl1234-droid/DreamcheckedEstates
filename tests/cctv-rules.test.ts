// Proves the CCTV log's Firestore rules against the emulator (the same shape
// as the Fire Panel's, see fire-panel-rules.test.ts):
//   1. a team can only read and write its own panel's log;
//   2. viewers can see it but not log to it, and a report can't be filed in
//      someone else's name;
//   3. reports are checked for shape (type, points, a camera on a down,
//      issue or restore, what a restore closes, not dated in the future);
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
  const r: Record<string, unknown> = { teamId, type: 'issue', at: now - MIN, points: 3, camera: 'Cam 3', createdAt: now, createdBy: uid, createdByName: uid, ...over };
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
    await setDoc(doc(db, 'cctvEvents', 'fresh'), report('controller', A, { createdAt: now - 2 * MIN }));
    // Logged 20 minutes ago: only a commander can remove it now.
    await setDoc(doc(db, 'cctvEvents', 'old'), report('controller', A, { createdAt: now - 20 * MIN }));
    await setDoc(doc(db, 'cctvEvents', 'theirs'), report('outsider', B));
  });
});

const as = (uid: string) => env.authenticatedContext(uid).firestore();

describe('cctv: team isolation', () => {
  it("a controller reads their own team's log", async () => {
    await assertSucceeds(getDocs(query(collection(as('controller'), 'cctvEvents'), where('teamId', '==', A))));
    await assertSucceeds(getDoc(doc(as('viewer'), 'cctvEvents', 'fresh')));
  });

  it("another team can neither read nor write it", async () => {
    await assertFails(getDoc(doc(as('outsider'), 'cctvEvents', 'fresh')));
    await assertFails(getDocs(query(collection(as('outsider'), 'cctvEvents'), where('teamId', '==', A))));
    await assertFails(setDoc(doc(as('outsider'), 'cctvEvents', 'x'), report('outsider', A)));
    await assertFails(deleteDoc(doc(as('outsiderCommander'), 'cctvEvents', 'old')));
    await assertFails(getDoc(doc(as('controller'), 'cctvEvents', 'theirs')));
  });

  it('a signed-out visitor sees nothing', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'cctvEvents', 'fresh')));
  });
});

describe('cctv: who can log', () => {
  it('a controller logs each kind of change', async () => {
    const db = as('controller');
    await assertSucceeds(setDoc(doc(db, 'cctvEvents', 'c1'), report('controller', A, { type: 'down', points: 5 })));
    await assertSucceeds(setDoc(doc(db, 'cctvEvents', 'c2'), report('controller', A, { type: 'issue', points: 3 })));
    await assertSucceeds(setDoc(doc(db, 'cctvEvents', 'c3'), report('controller', A, { type: 'restored', points: 0, restores: ['c1', 'c2'] })));
    await assertSucceeds(setDoc(doc(db, 'cctvEvents', 'c4'), report('controller', A, { type: 'check', points: 0, camera: undefined })));
  });

  it('a viewer cannot log', async () => {
    await assertFails(setDoc(doc(as('viewer'), 'cctvEvents', 'v'), report('viewer', A)));
  });

  it("nobody can log in someone else's name", async () => {
    await assertFails(setDoc(doc(as('controller'), 'cctvEvents', 'x'), report('controller2', A)));
  });
});

describe('cctv: report shape', () => {
  const tryWith = (over: Record<string, unknown>) =>
    setDoc(doc(as('controller'), 'cctvEvents', `s-${Math.random()}`), report('controller', A, over));

  it('rejects an unknown type', async () => {
    await assertFails(tryWith({ type: 'fire' }));
  });
  it('rejects points outside 0–100 or not a number', async () => {
    await assertFails(tryWith({ points: 101 }));
    await assertFails(tryWith({ points: -5 }));
    await assertFails(tryWith({ points: '10' }));
  });
  it('rejects an event dated in the future', async () => {
    await assertFails(tryWith({ at: Date.now() + 10 * MIN }));
  });
  it('a camera down or issue needs its camera', async () => {
    await assertFails(tryWith({ type: 'down', points: 5, camera: undefined }));
    await assertFails(tryWith({ type: 'issue', points: 3, camera: undefined }));
  });
  it('a restore needs its camera and what it closes', async () => {
    await assertFails(tryWith({ type: 'restored', points: 0 }));
    await assertFails(tryWith({ type: 'restored', points: 0, restores: [] }));
    await assertFails(tryWith({ type: 'restored', points: 0, camera: undefined, restores: ['x'] }));
  });
});

describe('cctv: report details', () => {
  const tryWith = (over: Record<string, unknown>) =>
    setDoc(doc(as('controller'), 'cctvEvents', `d-${Math.random()}`), report('controller', A, over));
  const full = {
    faultTypes: ['intermittent', 'norec'],
    priority: 'urgent',
    contractorNotified: true,
    contractorName: 'Acme CCTV',
    jobReference: 'J-1234',
    photos: [{ url: 'https://example.com/a.jpg', path: 'cctv/dreamland/x/a.jpg', name: 'a.jpg' }],
  };
  const edit = (uid: string) => [{ at: Date.now(), by: uid, byName: uid, changes: ['Priority: Normal → High'] }];

  it('a report can carry what is wrong, priority, contractor and photos', async () => {
    await assertSucceeds(tryWith(full));
    await assertSucceeds(tryWith({ type: 'check', points: 0, camera: undefined, checkResult: 'issues' }));
  });

  it('each detail must be the right shape', async () => {
    await assertFails(tryWith({ priority: 'whenever' }));
    await assertFails(tryWith({ faultTypes: 'nopic' }));
    await assertFails(tryWith({ contractorNotified: 'yes' }));
    await assertFails(tryWith({ contractorName: 'x'.repeat(121) }));
    await assertFails(tryWith({ jobReference: 7 }));
    await assertFails(tryWith({ photos: Array.from({ length: 7 }, (_, i) => ({ url: `u${i}`, path: `p${i}` })) }));
    await assertFails(tryWith({ type: 'check', points: 0, camera: undefined, checkResult: 'maybe' }));
  });

  it('the details can be edited, with history, and still checked', async () => {
    await assertSucceeds(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { ...full, priority: 'high', edits: edit('controller') }));
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'fresh'), { priority: 'whenever', edits: edit('controller') }));
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'fresh'), { priority: 'high' }));
  });
});

describe('cctv: edits keep their history, and a short undo', () => {
  const edit = (uid: string, n = 1) => Array.from({ length: n }, (_, i) => ({ at: Date.now() + i, by: uid, byName: uid, changes: ['Notes: (none) → "x"'] }));

  it('the filer can edit their report, any time, with an entry in its history', async () => {
    await assertSucceeds(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'corrected', edits: edit('controller') }));
  });

  it('a commander can edit anyone\'s', async () => {
    await assertSucceeds(updateDoc(doc(as('commander'), 'cctvEvents', 'old'), { camera: 'Elsewhere', edits: edit('commander') }));
  });

  it('nobody else can, nor another team, nor a viewer', async () => {
    await assertFails(updateDoc(doc(as('controller2'), 'cctvEvents', 'old'), { note: 'x', edits: edit('controller2') }));
    await assertFails(updateDoc(doc(as('outsiderCommander'), 'cctvEvents', 'old'), { note: 'x', edits: edit('outsiderCommander') }));
    await assertFails(updateDoc(doc(as('viewer'), 'cctvEvents', 'old'), { note: 'x', edits: edit('viewer') }));
  });

  it('an edit must record itself, signed by the editor', async () => {
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'no history' }));
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'x', edits: edit('commander') }));
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'x', edits: edit('controller', 2) }));
  });

  it('earlier history can never be rewritten or dropped', async () => {
    const first = edit('controller');
    await assertSucceeds(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'one', edits: first }));
    const forged = [{ ...first[0], changes: ['nothing to see'] }, ...edit('controller')];
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'two', edits: forged }));
    await assertSucceeds(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { note: 'two', edits: [...first, ...edit('controller')] }));
  });

  it('the type can change only within its family', async () => {
    await assertSucceeds(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { type: 'down', edits: edit('controller') }));
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'fresh'), { type: 'check', edits: edit('controller') }));
  });

  it('who filed it, when, and for which team can never change', async () => {
    await assertFails(updateDoc(doc(as('commander'), 'cctvEvents', 'old'), { createdBy: 'commander', edits: edit('commander') }));
    await assertFails(updateDoc(doc(as('commander'), 'cctvEvents', 'old'), { createdAt: 1, edits: edit('commander') }));
    await assertFails(updateDoc(doc(as('commander'), 'cctvEvents', 'old'), { teamId: 'otherSite', edits: edit('commander') }));
  });

  it('an edit cannot date it in the future', async () => {
    await assertFails(updateDoc(doc(as('controller'), 'cctvEvents', 'old'), { at: Date.now() + 10 * MIN, edits: edit('controller') }));
  });

  it('the filer can take it back within 15 minutes', async () => {
    await assertSucceeds(deleteDoc(doc(as('controller'), 'cctvEvents', 'fresh')));
  });

  it('but not after', async () => {
    await assertFails(deleteDoc(doc(as('controller'), 'cctvEvents', 'old')));
  });

  it("another controller can't remove it, even inside the window", async () => {
    await assertFails(deleteDoc(doc(as('controller2'), 'cctvEvents', 'fresh')));
  });

  it('a commander can remove it at any time', async () => {
    await assertSucceeds(deleteDoc(doc(as('commander'), 'cctvEvents', 'old')));
  });
});
