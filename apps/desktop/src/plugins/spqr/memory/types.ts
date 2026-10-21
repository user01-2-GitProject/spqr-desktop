/** One library shared across profiles on this machine, not a remote gateway's filesystem. */
export interface MemoryNote {
  id: string
  title: string
  content: string
  updatedAt: string
  revision: string
}
export interface MemoryLibrary {
  directory: string
  notes: MemoryNote[]
}
export interface MemoryApi {
  list(): Promise<MemoryLibrary>
  save(input: { id?: string; title: string; content: string; expectedRevision?: string }): Promise<MemoryNote>
  delete(input: { id: string; expectedRevision: string }): Promise<void>
}
