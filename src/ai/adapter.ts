import type { Personality } from '../engine/types';
import type { Observation } from './observation';

export interface DecisionRequest {
  prompt: string; observation: Observation; turn: number; slot: number; attempt: number; personality: Personality; handover: boolean;
}
/** Inference adapter. The simulation engine never depends on a specific implementation. */
export interface AIAdapter {
  id: string;
  label: string;
  kind: 'mock' | 'local' | 'remote' | 'replay';
  decide(req: DecisionRequest): Promise<string>;
}
