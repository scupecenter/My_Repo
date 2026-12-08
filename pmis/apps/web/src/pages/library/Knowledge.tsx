import { KnowledgeLessons } from '@/components/Knowledge';
import { LibraryTabs } from './LibraryTabs';

/** Library > Knowledge (FT2-16): the lessons of the project as a searchable library. */
export function LibraryKnowledge() {
  return (
    <div data-testid="page-library-knowledge">
      <LibraryTabs />
      <KnowledgeLessons />
    </div>
  );
}
