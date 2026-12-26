import { describe, expect, it } from 'vitest';
import { usageLoader, type UsageState } from './useUsage';

type Req = { resolve(v: string): void; reject(e: Error): void };
function setup() {
  const requests: Req[] = [];
  const published: UsageState<string>[] = [];
  const loader = usageLoader<string>(
    () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); }),
    (s) => { published.push(s); },
  );
  return { loader, requests, published };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const failure = (status?: number) => Object.assign(new Error('failed'), status === undefined ? {} : { status });

describe('usage loader', () => {
  it('403 and 404 hide the feature', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    requests[0].resolve('first');
    await settle();
    loader.load();
    requests[1].reject(failure(403));
    await settle();
    expect(published.at(-1)).toEqual({ status: 'hidden', data: null });
    loader.load();
    requests[2].reject(failure(404));
    await settle();
    expect(published.at(-1)).toEqual({ status: 'hidden', data: null });
    loader.load();
    requests[3].resolve('back');
    await settle();
    expect(published.at(-1)).toEqual({ status: 'ready', data: 'back' });
  });

  it('another failure keeps the last data', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    requests[0].reject(failure(500));
    await settle();
    expect(published.at(-1)).toEqual({ status: 'failed', data: null });
    loader.load();
    requests[1].resolve('first');
    await settle();
    loader.load();
    requests[2].reject(failure());
    await settle();
    expect(published.at(-1)).toEqual({ status: 'failed', data: 'first' });
    loader.load();
    requests[3].resolve('second');
    await settle();
    expect(published.at(-1)).toEqual({ status: 'ready', data: 'second' });
  });

  it('a late older answer is dropped', async () => {
    const { loader, requests, published } = setup();
    loader.load();
    loader.load();
    requests[1].resolve('newer');
    await settle();
    requests[0].resolve('older');
    await settle();
    expect(published).toEqual([{ status: 'ready', data: 'newer' }]);
    loader.load();
    loader.stop();
    requests[2].resolve('after stop');
    await settle();
    expect(published).toHaveLength(1);
  });
});
