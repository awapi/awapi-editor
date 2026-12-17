import { filterLog } from './logTail';

self.onmessage = ({ data }: MessageEvent<{ lines: string[]; include: string; exclude: string }>) => {
  try {
    self.postMessage({ matches: filterLog(data.lines, data.include, data.exclude, true) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
