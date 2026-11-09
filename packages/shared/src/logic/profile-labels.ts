/** What the profile's title field is called on screen. The stored field keeps its old name (userClass). */
export const PERCEIVED_TITLE_LABEL = 'Perceived title';

/** What a screen reader says for the account control: name, title (when there is one), then rank. */
export function accountAccessibilityLabel(name: string, title: string, rank: string): string {
  const trimmed = title.trim();
  return trimmed ? `${name}, ${trimmed}, rank ${rank}` : `${name}, rank ${rank}`;
}
