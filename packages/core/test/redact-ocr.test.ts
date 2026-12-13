import { describe, expect, it } from "vite-plus/test";
import { parseTesseractWords, type TesseractPageLike } from "../src/index";

describe("parseTesseractWords", () => {
  it("extracts and normalizes word boxes from Tesseract blocks while filtering noise", () => {
    const page: TesseractPageLike = {
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  words: [
                    {
                      text: "Bearer",
                      confidence: 95,
                      bbox: { x0: 100, y0: 200, x1: 220, y1: 230 },
                    },
                    {
                      text: "sk-proj-1234567890abcdefghij",
                      confidence: 91,
                      bbox: { x0: 240, y0: 200, x1: 960, y1: 230 },
                    },
                    {
                      text: "   ",
                      confidence: 80,
                      bbox: { x0: 0, y0: 0, x1: 10, y1: 10 },
                    },
                    {
                      text: "zero-area",
                      confidence: 80,
                      bbox: { x0: 50, y0: 50, x1: 50, y1: 60 },
                    },
                    {
                      text: "low-conf",
                      confidence: 20,
                      bbox: { x0: 10, y0: 10, x1: 50, y1: 30 },
                    },
                  ],
                },
                {
                  words: [
                    {
                      text: "clamped",
                      confidence: 88,
                      bbox: { x0: -20, y0: 980, x1: 2000, y1: 1120 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const words = parseTesseractWords(page, 1920, 1080, { minConfidence: 50 });
    expect(words).toHaveLength(3);
    expect(words[0]).toEqual({
      text: "Bearer",
      x: 100 / 1920,
      y: 200 / 1080,
      w: 120 / 1920,
      h: 30 / 1080,
      conf: 95,
      lineId: "0:0:0",
    });
    expect(words[1]).toEqual({
      text: "sk-proj-1234567890abcdefghij",
      x: 240 / 1920,
      y: 200 / 1080,
      w: 720 / 1920,
      h: 30 / 1080,
      conf: 91,
      lineId: "0:0:0",
    });
    expect(words[2]).toEqual({
      text: "clamped",
      x: 0,
      y: 980 / 1080,
      w: 1,
      h: 100 / 1080,
      conf: 88,
      lineId: "0:0:1",
    });
  });

  it("extracts word boxes from Tesseract TSV output and ignores non-word rows", () => {
    const tsv = [
      "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
      "1\t1\t0\t0\t0\t0\t0\t0\t1000\t500\t-1\t",
      "4\t1\t1\t1\t1\t0\t50\t100\t400\t20\t-1\t",
      "5\t1\t1\t1\t1\t1\t50\t100\t120\t20\t96.5\tOPENAI_API_KEY=sk-proj-secretvalue12345678",
      "5\t1\t1\t1\t2\t1\t50\t140\t80\t20\t-1\tignored-marker",
      "5\t1\t1\t1\t2\t2\t140\t140\t100\t20\t84\tpublic_label",
    ].join("\r\n");

    const words = parseTesseractWords({ blocks: null, tsv }, 1000, 500);
    expect(words).toEqual([
      {
        text: "OPENAI_API_KEY=sk-proj-secretvalue12345678",
        x: 0.05,
        y: 0.2,
        w: 0.12,
        h: 0.04,
        conf: 96.5,
        lineId: "1:1:1:1",
      },
      {
        text: "public_label",
        x: 0.14,
        y: 0.28,
        w: 0.1,
        h: 0.04,
        conf: 84,
        lineId: "1:1:1:2",
      },
    ]);
  });

  it("returns [] for invalid dimensions or empty OCR payloads", () => {
    expect(parseTesseractWords({ blocks: [], tsv: null }, 0, 1080)).toEqual([]);
    expect(parseTesseractWords("", 1920, 1080)).toEqual([]);
    expect(parseTesseractWords({ blocks: null, tsv: null }, 1920, 1080)).toEqual([]);
  });
});
