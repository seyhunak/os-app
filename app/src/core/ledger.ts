/**
 * Updates the last AI brief already read are carried by its note, so only newer ones are sent.
 * With no AI brief yet, the last day's. At most this many, each cut to this length, to keep the prompt small.
 */
export const UPDATES_SENT = 20;
export const UPDATE_CHARS = 280;
