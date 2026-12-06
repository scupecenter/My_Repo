import { Flag } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * FT-12: the toggle that marks or unmarks one task or register record as a
 * user-defined milestone. Presentational: the caller wires the mutation.
 * Hidden entirely when the caller may not mark (no edit right).
 */
export default function MilestoneToggle({ marked, canEdit, pending, onToggle }: {
  marked: boolean;
  canEdit: boolean;
  pending: boolean;
  onToggle: (next: boolean) => void;
}) {
  const { t } = useTranslation();
  if (!canEdit) return null;
  return (
    <button
      type="button"
      className={`btn ${marked ? 'btn-primary' : ''}`}
      aria-pressed={marked}
      disabled={pending}
      data-testid="milestone-toggle"
      onClick={() => onToggle(!marked)}
    >
      <Flag size={16} />
      {t(marked ? 'milestones.marked' : 'milestones.mark')}
    </button>
  );
}
