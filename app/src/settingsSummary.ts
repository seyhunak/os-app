import type { Status } from './api';
import { gigabytes } from './core/models';

export interface SectionState {
  /** Set up and working, so the section starts collapsed. */
  configured: boolean;
  /** Shown beside the title while collapsed. */
  summary: string;
}

/** Composio needs only its key. */
export function composioState(status: Pick<Status, 'composio'>): SectionState {
  return status.composio ? { configured: true, summary: 'Composio connected' } : { configured: false, summary: 'Composio key needed' };
}

/** The model on this phone. Without it no brief can be written, so the section starts open. */
export function modelState(status: Pick<Status, 'model' | 'thinking'>): SectionState {
  const { model, thinking } = status;
  return model.installed
    ? { configured: true, summary: `${model.name} · thinking ${thinking ? 'on' : 'off'}` }
    : { configured: false, summary: `${model.name} to download · ${gigabytes(model.bytes)}` };
}
