import type { SessionData } from './session';

export interface WorkspaceList {
  activeId: string;
  items: { id: string; name: string }[];
}

export type WorkspaceRequest =
  | { action: 'list' }
  | { action: 'create'; name: string }
  | { action: 'rename'; id: string; name: string }
  | { action: 'delete'; id: string }
  | { action: 'switch'; id: string; from: string; session: SessionData };
