import { TimeMap, mapFromKeptSpans, type KeptSpan } from "../src/timemap";

const SPANS: KeptSpan[] = [
  { srcIn: 1.30531, srcOut: 9.519689999999999, outIn: 0, outOut: 8.214379999999998 },
  { srcIn: 10.6995, srcOut: 20.435, outIn: 8.214379999999998, outOut: 17.949879999999997 },
  { srcIn: 20.752, srcOut: 24.518, outIn: 17.949879999999997, outOut: 21.71588 },
  { srcIn: 29.304, srcOut: 68.3526, outIn: 21.71588, outOut: 60.76447999999999 },
  { srcIn: 71.0059, srcOut: 81.0611, outIn: 60.76447999999999, outOut: 70.81967999999999 },
  { srcIn: 81.6515, srcOut: 120.401, outIn: 70.81967999999999, outOut: 109.56917999999999 },
  { srcIn: 121.366, srcOut: 133.935, outIn: 109.56917999999999, outOut: 122.13817999999999 },
  { srcIn: 136.737, srcOut: 166.219, outIn: 122.13817999999999, outOut: 151.62018 },
  { srcIn: 167.648, srcOut: 176.577, outIn: 151.62018, outOut: 160.54918 },
  { srcIn: 179.797, srcOut: 187.327, outIn: 160.54918, outOut: 168.07918 },
];

export const feMap = (): TimeMap => mapFromKeptSpans(SPANS);
