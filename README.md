# Firebase Studio

This is a NextJS starter in Firebase Studio.

To get started, take a look at src/app/page.tsx.

## Running it locally

Everything runs against the Firebase Emulator Suite, under the `demo-invictus`
project id, which the emulators guarantee can never reach a real project:

```bash
npx firebase emulators:start --only auth,firestore,storage
NEXT_PUBLIC_USE_EMULATORS=1 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
  FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
  npm run dev
```

`NEXT_PUBLIC_USE_EMULATORS` is compiled out of production builds.

## Tests

`npm test` starts the Firestore emulator and runs everything in `tests/`:
the Fire Panel and CCTV health rules and their Firestore rules, report
edits, and which pages the app shows.
