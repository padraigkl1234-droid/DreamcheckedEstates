'use client';

// Loading a team's health log (CCTV or Fire Panel) live from Firestore, and
// the page clock that moves timers on: missed checks at midnight, the
// 24-hour fire clear, "open for" durations.

import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export function useHealthLog<T extends { id: string }>(collectionName: string, teamId: string | null, what: string) {
  const [events, setEvents] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!teamId) return;
    const q = query(collection(db, collectionName), where('teamId', '==', teamId));
    return onSnapshot(
      q,
      (snap) => {
        setEvents(snap.docs.map((d) => ({ ...(d.data() as T), id: d.id })));
        setLoaded(true);
        setUpdatedAt(Date.now());
        setNow(Date.now());
        setLoadError(null);
      },
      (err) => {
        console.error(`Could not load the ${what}:`, err);
        setLoaded(true);
        setLoadError(`The ${what} could not be loaded. If this is new, the Firestore rules may need publishing.`);
      }
    );
  }, [collectionName, teamId, what]);

  return { events, loaded, updatedAt, loadError, now };
}
