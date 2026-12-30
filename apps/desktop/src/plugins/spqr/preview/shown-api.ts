/** What the main process offers the Preview window (`electron/shown-page.ts`). Types only. */

export type ShownRefusal = 'large' | 'missing' | 'outside' | 'special'

export type ShownKind = 'html' | 'image' | 'markdown' | 'pdf'

export type ShownEvent =
  | { host: string; id: string; type: 'blocked' | 'link' }
  | { id: string; type: 'crashed' | 'gone' | 'updated' }

export interface ShownApi {
  close(id: string): Promise<void>
  onEvent(callback: (event: ShownEvent) => void): () => void
  /** `src` starts a `<webview>` of the partition `spqr-show`; the main process loads the file in it. */
  /** The same for the project that is running, in the partition `spqr-run`. */
  openRunning(run: string): Promise<{ error: ShownRefusal } | { id: string; src: string }>
  open(project: string, file: string): Promise<{ error: ShownRefusal } | { id: string; kind: ShownKind; src: string }>
}
