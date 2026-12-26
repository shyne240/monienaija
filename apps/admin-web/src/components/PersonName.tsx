import React, { useEffect, useState } from 'react';
import { ApiClient } from '../services/api-client';
import { useAuthStore } from '../store/auth-store';

/** Staff login keys and support-staff ids. Anything else is already a name or a word. */
const KEY =
  /local-admin-credential:|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const known = new Map<string, string>();
let waiting = new Map<string, Array<() => void>>();
let timer: ReturnType<typeof setTimeout> | null = null;

function ask(id: string, done: () => void) {
  waiting.set(id, [...(waiting.get(id) ?? []), done]);
  // One question for everyone on the page, not one per row.
  timer ??= setTimeout(() => {
    const batch = waiting;
    waiting = new Map();
    timer = null;
    const ids = [...batch.keys()].slice(0, 100);
    void (async () => {
      try {
        const names = useAuthStore.getState().principal?.readOnlyPrincipal
          ? // An auditor's role may only read, so the question is asked as a read.
            await ApiClient.get<Record<string, string>>(
              `/internal/staff-names?ids=${encodeURIComponent(ids.join(','))}`,
            )
          : await ApiClient.post<Record<string, string>>('/internal/staff-names', { ids });
        for (const key of ids) if (names?.[key]) known.set(key, names[key]!);
      } catch {
        // The page still works; it says "A staff member" instead of the name.
      }
      for (const list of batch.values()) for (const tell of list) tell();
    })();
  }, 30);
}

/** Who did something, by name. Never shows the login key behind it. */
export const PersonName: React.FC<{ id: string | null | undefined; none?: string }> = ({
  id,
  none = '—',
}) => {
  const me = useAuthStore((state) => state.principal?.principalId);
  const [, refresh] = useState(0);
  const lookUp = !!id && id !== me && KEY.test(id) && !known.has(id);
  useEffect(() => {
    if (!lookUp || !id) return;
    let live = true;
    ask(id, () => live && refresh((count) => count + 1));
    return () => {
      live = false;
    };
  }, [lookUp, id]);
  if (!id) return <>{none}</>;
  if (id === me) return <>you</>;
  if (id === 'SYSTEM_SEED' || id === 'system') return <>MonieNaija</>;
  if (!KEY.test(id)) return <>{id}</>;
  return <>{known.get(id) ?? 'a staff member'}</>;
};
