import { splitReviewParagraphs } from '../weekly-review-text';

describe('splitReviewParagraphs', () => {
  it('returns one paragraph for text with no blank line', () => {
    expect(splitReviewParagraphs('You kept Run going on Monday.')).toEqual(['You kept Run going on Monday.']);
  });
  it('splits on a blank line into the two paragraphs the review is written as', () => {
    expect(splitReviewParagraphs('First paragraph.\n\nSecond paragraph.')).toEqual(['First paragraph.', 'Second paragraph.']);
  });
  it('treats Windows line endings, extra blank lines and blank lines holding spaces as one break', () => {
    expect(splitReviewParagraphs('One.\r\n\r\nTwo.\n\n\n\nThree.\n  \t \nFour.')).toEqual(['One.', 'Two.', 'Three.', 'Four.']);
  });
  it('keeps a single line break inside its paragraph, as a space', () => {
    expect(splitReviewParagraphs('A line\nthat wraps.\n\nNext.')).toEqual(['A line that wraps.', 'Next.']);
  });
  it('trims the text and drops empty paragraphs', () => {
    expect(splitReviewParagraphs('\n\n  Hello.  \n\n\n')).toEqual(['Hello.']);
  });
  it('gives nothing for empty, blank or non-string input', () => {
    expect(splitReviewParagraphs('')).toEqual([]);
    expect(splitReviewParagraphs('  \n \n\n  ')).toEqual([]);
    expect(splitReviewParagraphs(null)).toEqual([]);
    expect(splitReviewParagraphs(undefined)).toEqual([]);
    expect(splitReviewParagraphs(42 as unknown as string)).toEqual([]);
  });
  it('never cuts the text: every word of a long review comes back', () => {
    const long = `${'word '.repeat(300).trim()}\n\n${'more '.repeat(300).trim()}`;
    const out = splitReviewParagraphs(long);
    expect(out).toHaveLength(2);
    expect(out.join(' ').split(' ').length).toBe(600);
    expect(out.join('')).not.toMatch(/…/);
  });
  it('treats markup-looking text as plain text and does not alter it', () => {
    expect(splitReviewParagraphs('<b>Bold</b> & "quotes"')).toEqual(['<b>Bold</b> & "quotes"']);
  });
});
