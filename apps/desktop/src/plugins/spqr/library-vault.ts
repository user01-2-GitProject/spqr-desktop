/** Sent when the Library folder changes, so every open map (Library and Graph
 *  windows both stay mounted while hidden) re-reads it. */
export const LIBRARY_CHANGED_EVENT = 'spqr:library-changed'

/** The vault's folder name, e.g. "Library of Alexandria" for /home/jimmy/Library of Alexandria. */
export const vaultName = (directory: string) => directory.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || directory
