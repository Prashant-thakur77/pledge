import { CallError } from '@pledge/wallet';
import { expect, it, vi } from 'vitest';
import { onceMore } from '../src/lib/play';

it('takes a step for done when an earlier try went through without an answer, and only then', async () => {
  const refused = async () => { throw new CallError('This invoice is already in the registry.', 1); };
  expect(await onceMore(1, async () => 'mine', refused)).toEqual({ value: 'mine' });
  await expect(onceMore(1, async () => undefined, refused)).rejects.toThrow('already in the registry');
  const look = vi.fn(async () => 'mine');
  await expect(onceMore(2, look, refused)).rejects.toThrow('already in the registry');
  await expect(onceMore(1, look, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  expect(await onceMore(1, look, async () => ({ value: 'new', hash: 'ab' }))).toEqual({ value: 'new', hash: 'ab' });
  expect(look).not.toHaveBeenCalled();
});
