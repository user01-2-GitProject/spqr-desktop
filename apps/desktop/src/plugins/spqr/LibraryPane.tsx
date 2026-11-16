import React from 'react';
import { MemoryMap } from './Columns';

/** Floating window showing the Library of Alexandria */
export function LibraryPane() {
  return (
    <div className="spqr-library-pane" data-slot="spqr_library">
      <section className="spqr-library-section">
        <h4>Library of Alexandria</h4>
        <MemoryMap />
      </section>
    </div>
  );
}
