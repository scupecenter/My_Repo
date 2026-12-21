import { useTranslation } from 'react-i18next';
import { passwordStrength } from '@/lib/passwordStrength';

/** Live strength meter under a new-password field (SEC27): 4 segments + label, updates on every keystroke. */
export function PasswordStrength({ password, personal = [], testid = 'password-strength' }: {
  password: string;
  personal?: string[];
  testid?: string;
}) {
  const { t } = useTranslation();
  if (!password) return null;
  const { score, label } = passwordStrength(password, personal);
  const tone = score <= 1 ? 'bg-lateInk' : score === 2 ? 'bg-waitInk' : 'bg-doneInk';
  return (
    <div className="mt-1 space-y-1" data-testid={testid} data-score={score}>
      <div className="flex gap-1" role="meter" aria-valuemin={0} aria-valuemax={4} aria-valuenow={score} aria-label={t('passwordPolicy.strength')}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-1.5 flex-1 rounded ${i < score ? tone : 'bg-card2'}`} />
        ))}
      </div>
      <p className="text-xs text-mute">{t('passwordPolicy.strength')}: {t(`passwordPolicy.strength_${label}`)}</p>
    </div>
  );
}
