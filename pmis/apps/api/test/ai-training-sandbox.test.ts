import { describe, expect, it } from 'vitest';
import {
  TRAINING_CATALOG,
  gradeTrainingQuiz,
  publicTrainingModule,
  trainingAnswerLeakCheck,
  trainingProgress,
  trainingServeGate,
  type TrainingModule,
} from '../src/ai/training-sandbox';

const module_: TrainingModule = {
  moduleId: 'ask-basics',
  role: 'engineer',
  titleAr: 'أساسيات Ask',
  titleEn: 'Ask basics',
  contentVersion: 2,
  contentApproved: true,
  dataSource: 'simulation',
  quiz: [
    { questionId: 'q1', correctOptionId: 'a', optionIds: ['a', 'b'] },
    { questionId: 'q2', correctOptionId: 'b', optionIds: ['a', 'b'] },
  ],
  passScorePercent: 50,
};

describe('AI-11.01 training on simulation data only', () => {
  it('serves approved simulation content with a visible badge', () => {
    const v = trainingServeGate(module_, 'engineer');
    expect(v.servable).toBe(true);
    expect(v.simulationBadgeEn).toContain('not production');
  });
  it('refuses production data, unapproved content and wrong role', () => {
    expect(trainingServeGate({ ...module_, dataSource: 'production' as never }, 'engineer').reason)
      .toBe('production_data_forbidden');
    expect(trainingServeGate({ ...module_, contentApproved: false }, 'engineer').reason)
      .toBe('content_not_approved');
    expect(trainingServeGate(module_, 'finance').reason).toBe('role_mismatch');
  });
  it('grades quizzes and tracks completion with permissioned visibility', () => {
    expect(gradeTrainingQuiz(module_, { q1: 'a', q2: 'a' })).toMatchObject({ correct: 1, scorePercent: 50, passed: true });
    const progress = trainingProgress('learner1', [
      { moduleId: 'ask-basics', passed: true },
      { moduleId: 'reports', passed: false },
    ]);
    expect(progress.completedModuleIds).toEqual(['ask-basics']);
    expect(progress.visibleTo('learner1', [])).toBe(true);
    expect(progress.visibleTo('other', [])).toBe(false);
    expect(progress.visibleTo('boss', ['training.progress.read'])).toBe(true);
  });
  it('serves the approved catalogue without correct options', () => {
    expect(TRAINING_CATALOG.length).toBeGreaterThan(0);
    for (const m of TRAINING_CATALOG) {
      const view = publicTrainingModule(m, 'learner');
      expect(view?.data_source).toBe('simulation');
      expect(JSON.stringify(view)).not.toContain('correctOptionId');
      expect(view?.quiz.length).toBe(m.quiz.length);
    }
    expect(publicTrainingModule({ ...module_, contentApproved: false }, 'engineer')).toBeNull();
  });
  it('detects production record leakage in a training answer', () => {
    expect(trainingAnswerLeakCheck('الموقع SITE-991 جاهز', ['SITE-991']).clean).toBe(false);
    expect(trainingAnswerLeakCheck('موقع تجريبي جاهز', ['SITE-991']).clean).toBe(true);
  });
});
