import { useEffect, useState } from 'react';
import type { OfficeSettingsView } from '../../../shared/officeSettings';
import { apiFetchJson } from '../api';
import { NO_OFFICE } from '../officeMenu';

/** null until /api/office answers; NO_OFFICE when the request fails. */
export function useOfficeSettings(): OfficeSettingsView | null {
  const [office, setOffice] = useState<OfficeSettingsView | null>(null);
  useEffect(() => {
    let alive = true;
    apiFetchJson<OfficeSettingsView>('/api/office')
      .then((view) => { if (alive) setOffice(view); })
      .catch(() => { if (alive) setOffice(NO_OFFICE); });
    return () => { alive = false; };
  }, []);
  return office;
}
