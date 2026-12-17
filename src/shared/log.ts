export const LOG_CHUNK_BYTES = 128 * 1024;

export interface LogCursor {
  identity: string;
  offset: number;
  checkpoint: string;
}

export interface LogChunk {
  cursor: LogCursor;
  bytes: Uint8Array;
  reset?: 'rotated' | 'truncated';
  clipped: boolean;
}
