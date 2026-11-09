/**
 * The weekly review is written as up to two paragraphs separated by a blank line. Both screens show every paragraph in full
 * (no cut-off): this splits the saved text into the paragraphs to show. A single line break inside a paragraph becomes a space.
 * Anything that is not text gives no paragraphs.
 */
export function splitReviewParagraphs(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n(?:[ \t]*\n)*/)
    .map(part => part.replace(/\s*\n\s*/g, ' ').trim())
    .filter(part => part.length > 0);
}
