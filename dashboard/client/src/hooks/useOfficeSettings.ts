import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfficeSettingsView } from '../../../shared/officeSettings';
import { apiFetchJson } from '../api';

export interface OfficeState { office: OfficeSettingsView | null; failed: boolean; reload: () => void }

type OfficeAnswer = Omit<OfficeState, 'reload'>;

/**
 * Asks for the office and publishes each answer. A failure keeps the last office (null
 * before the first answer), so it never reads as an office with nothing set up; an older
 * request that ends after a newer one is dropped.
 */
export function officeLoader(request: () => Promise<OfficeSettingsView>, publish: (answer: OfficeAnswer) => void) {
  let office: OfficeSettingsView | null = null;
  let sent = 0;
  let answered = 0;
  let stopped = false;
  const answer = (id: number, failed: boolean) => {
    answered = id;
    publish({ office, failed });
  };
  return {
    load() {
      const id = ++sent;
      const current = () => !stopped && id > answered;
      request().then(
        (view) => { if (current()) { office = view; answer(id, false); } },
        () => { if (current()) answer(id, true); },
      );
    },
    stop() { stopped = true; },
  };
}

/** office is null until /api/office first answers; failed while the newest answer is a failure; reload asks again. */
export function useOfficeSettings(): OfficeState {
  const [answer, setAnswer] = useState<OfficeAnswer>({ office: null, failed: false });
  const loader = useRef<ReturnType<typeof officeLoader> | null>(null);
  useEffect(() => {
    const current = officeLoader(() => apiFetchJson<OfficeSettingsView>('/api/office'), setAnswer);
    loader.current = current;
    current.load();
    return () => current.stop();
  }, []);
  const reload = useCallback(() => loader.current?.load(), []);
  return { ...answer, reload };
}
