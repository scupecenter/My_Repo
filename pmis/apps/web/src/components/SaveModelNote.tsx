import { useTranslation } from 'react-i18next';

/**
 * The declared save model of a settings section (must-have 9): one small line under the section title
 * saying whether the section saves instantly or with the Save button, and that the change applies as soon
 * as it is saved. Every converted settings section renders one; the caller picks the model from the page's
 * real save flow (a Save button / FormDialog means "button", a change that writes at once means "instant").
 */
export function SaveModelNote({ model, testid = 'save-model-note' }: { model: 'instant' | 'button'; testid?: string }) {
  const { t } = useTranslation();
  return <p className="text-xs text-mute" data-testid={testid}>{t(model === 'instant' ? 'settings.save_model_instant' : 'settings.save_model_button')}</p>;
}
