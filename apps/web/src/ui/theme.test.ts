import { describe, expect, it } from 'vitest';
import { isWeakDevice } from './theme';

describe('isWeakDevice (repli sans flou)', () => {
  it('appareil faible : 4 Go ou moins, ou 4 cœurs ou moins', () => {
    expect(isWeakDevice({ deviceMemory: 4, hardwareConcurrency: 8 })).toBe(true);
    expect(isWeakDevice({ deviceMemory: 8, hardwareConcurrency: 4 })).toBe(true);
    expect(isWeakDevice({ deviceMemory: 2 })).toBe(true);
  });

  it('appareil confortable', () => {
    expect(isWeakDevice({ deviceMemory: 8, hardwareConcurrency: 8 })).toBe(false);
  });

  it('une information absente (Safari) ne rend pas l’appareil faible', () => {
    expect(isWeakDevice({ hardwareConcurrency: 6 })).toBe(false);
    expect(isWeakDevice({})).toBe(false);
  });
});
