import { describe, expect, it } from 'vitest';
import { fullscreenOffer, isIos } from './fullscreen';

describe('plein écran', () => {
  it('bouton si l’API existe, aide sur iPhone, rien en mode autonome', () => {
    expect(fullscreenOffer({ api: true, ios: false, standalone: false })).toBe('button');
    expect(fullscreenOffer({ api: false, ios: true, standalone: false })).toBe('ios-hint');
    expect(fullscreenOffer({ api: false, ios: false, standalone: false })).toBe('none');
    expect(fullscreenOffer({ api: true, ios: true, standalone: true })).toBe('none');
  });

  it('reconnaît l’iPhone et l’iPad', () => {
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(isIos('Mozilla/5.0 (Linux; Android 15)', 'Linux armv8l', 5)).toBe(false);
  });
});
