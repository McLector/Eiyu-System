import { accountAccessibilityLabel, PERCEIVED_TITLE_LABEL } from '../profile-labels';
import { normalizeProfileEdit } from '../validation';

describe('perceived title wording', () => {
  it('uses the words Perceived title', () => {
    expect(PERCEIVED_TITLE_LABEL).toBe('Perceived title');
  });

  it('speaks name, title and rank in that order', () => {
    expect(accountAccessibilityLabel('Yuki Tanaka', 'Ranger', 'C')).toBe('Yuki Tanaka, Ranger, rank C');
  });

  it('leaves out an empty title instead of leaving a gap', () => {
    expect(accountAccessibilityLabel('Adventurer', '', 'E')).toBe('Adventurer, rank E');
  });

  it('treats a title of only spaces as empty', () => {
    expect(accountAccessibilityLabel('Adventurer', '   ', 'E')).toBe('Adventurer, rank E');
  });

  it('keeps the title text exactly as the person wrote it', () => {
    expect(accountAccessibilityLabel('A', 'Night, Owl', 'B')).toBe('A, Night, Owl, rank B');
  });
});

describe('perceived title validation message', () => {
  it('names the field Perceived title when the title is too long', () => {
    expect(() => normalizeProfileEdit({ displayName: 'Yuki', userClass: 'x'.repeat(200) }))
      .toThrow(/^Perceived title /);
  });

  it('still names Display name for the name field', () => {
    expect(() => normalizeProfileEdit({ displayName: 'x'.repeat(200), userClass: 'Ranger' }))
      .toThrow(/^Display name /);
  });
});
