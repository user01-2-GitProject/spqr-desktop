import { atom } from 'nanostores'

/**
 * Group-chat messages seen since this SPQR session started.
 *
 * Deliberately not persisted: the board (board.ts) keeps posts, but these
 * counters only cover this session. The Forum's gazette is therefore labelled "since
 * SPQR opened", never "today", and this list must not pretend otherwise.
 */
export const $everyoneChatTimestamps = atom<number[]>([])

export function recordEveryoneMessage(timestamp = Date.now()) {
  $everyoneChatTimestamps.set([...$everyoneChatTimestamps.get(), timestamp])
}
