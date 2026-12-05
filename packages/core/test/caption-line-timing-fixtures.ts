import { captionKeyFor } from "../src/overrides";
import type { CaptionLine } from "../src/captions";

export const packedLines = (): CaptionLine[] => [
  {
    start: 0,
    end: 2,
    words: [
      { text: "one", start: 0, end: 0.8, srcStart: 10 },
      { text: "two", start: 0.8, end: 2, srcStart: 11 },
    ],
  },
  {
    start: 2,
    end: 3.5,
    words: [
      { text: "three", start: 2, end: 2.6, srcStart: 12 },
      { text: "four", start: 2.6, end: 3.5, srcStart: 13 },
    ],
  },
  {
    start: 3.5,
    end: 6,
    words: [
      { text: "five", start: 3.5, end: 4.4, srcStart: 14 },
      { text: "six", start: 4.4, end: 6, srcStart: 15 },
    ],
  },
];

export const LINE_A = captionKeyFor(10);
export const LINE_B = captionKeyFor(12);
export const LINE_C = captionKeyFor(14);
