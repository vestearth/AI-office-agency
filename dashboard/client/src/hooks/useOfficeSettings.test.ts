import { describe, expect, it } from 'vitest';
import type { OfficeSettingsView } from '../../../shared/officeSettings';
import { officeLoader } from './useOfficeSettings';

const office = (name: string): OfficeSettingsView => ({
  name: 'AI Dev Office', projects: [{ name, prefixes: [] }], menu: { release: false, knowledge: true, signals: false, usage: false }, links: [], problems: [],
});

/** A loader whose requests the test answers by hand, and everything it published. */
function setup() {
  const requests: { resolve(view: OfficeSettingsView): void; reject(error: Error): void }[] = [];
  const published: { office: OfficeSettingsView | null; failed: boolean }[] = [];
  const loader = officeLoader(
    () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); }),
    (state) => { published.push(state); },
  );
  return { loader, requests, published };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('office settings request', () => {
  it('a failed first load is not an empty office, and a later success clears the failure', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    requests[0].reject(new Error('down'));
    await settle();
    expect(published).toEqual([{ office: null, failed: true }]);
    loader.load();
    requests[1].resolve(office('alpha'));
    await settle();
    expect(published.at(-1)).toEqual({ office: office('alpha'), failed: false });
  });

  it('a failed reload keeps the last office', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    requests[0].resolve(office('alpha'));
    await settle();
    loader.load();
    requests[1].reject(new Error('down'));
    await settle();
    expect(published.at(-1)).toEqual({ office: office('alpha'), failed: true });
  });

  it('an older request that ends late does not undo a newer answer, and nothing is published after stop', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    loader.load();
    requests[1].resolve(office('beta'));
    await settle();
    requests[0].reject(new Error('timed out'));
    await settle();
    expect(published).toEqual([{ office: office('beta'), failed: false }]);
    loader.load();
    loader.stop();
    requests[2].resolve(office('alpha'));
    await settle();
    expect(published).toHaveLength(1);
  });
});
