import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJson } from '../persist/storage';
import { getStudioStyle, studioRequirement } from './studio-style';
import { cosmeticsState } from '../cosmetics/store';

vi.mock('../persist/storage', () => ({ readJson: vi.fn(), writeJson: vi.fn() }));
vi.mock('../cosmetics/store', () => ({ cosmeticsState: vi.fn() }));

describe('Collections du Studio 3D', () => {
  afterEach(() => vi.resetAllMocks());

  it('conserve les choix existants et ajoute les sculptures par défaut', () => {
    vi.mocked(readJson).mockReturnValue({ chess: 'jade', angle: 15, token: 'lion' });
    expect(getStudioStyle()).toMatchObject({
      chess: 'jade', angle: 15, token: 'lion', pieces: 'royal', die: 'ivoire',
    });
  });

  it('ne débloque rien avec le seul stockage local', () => {
    vi.mocked(readJson).mockReturnValue({ pieces: 'celadon', die: 'meteore' });
    expect(getStudioStyle()).toMatchObject({ pieces: 'royal', die: 'ivoire' });
  });

  it.each([
    ['astral', 'ludo-first-arrival'],
    ['bogolan', 'ludo-loyal-10'],
    ['meteore', 'ludo-win-4'],
  ])('débloque chaque dé et Céladon à partir des succès du compte · %s', (die, id) => {
    vi.mocked(readJson).mockReturnValue({ pieces: 'celadon', die });
    vi.mocked(cosmeticsState).mockReturnValue({
      signedIn: true, unlockedAchievements: [id, 'chess-marathon-10'],
      catalogVersion: 1, items: [], seasons: [], loadout: {}, balance: null,
    });
    expect(getStudioStyle()).toMatchObject({ pieces: 'celadon', die });
    vi.mocked(cosmeticsState).mockReturnValue(null);
    expect(studioRequirement(die)).toBeTruthy();
  });
});
