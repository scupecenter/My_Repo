/**
 * AI-11.01 — in-system training assistant on simulated data only.
 *
 * Role-based learning paths with short quizzes and completion tracking.
 * Training never touches production data: every exercise runs against a
 * labelled simulation dataset, content is approved and versioned (the
 * model does not author training content unreviewed), and completion is
 * visible only with permission.
 */

export interface TrainingModule {
  moduleId: string;
  role: string;
  titleAr: string;
  titleEn: string;
  /** Approved content version; unapproved drafts cannot be served. */
  contentVersion: number;
  contentApproved: boolean;
  /** Exercises run on simulation data, never production records. */
  dataSource: 'simulation';
  quiz: Array<{ questionId: string; correctOptionId: string; optionIds: string[] }>;
  passScorePercent: number;
}

export interface TrainingServeVerdict {
  servable: boolean;
  reason?: 'content_not_approved' | 'production_data_forbidden' | 'role_mismatch';
  simulationBadgeAr?: string;
  simulationBadgeEn?: string;
}

/** AI-11.01 gate before a training module is shown to a learner. */
export function trainingServeGate(module: TrainingModule, learnerRole: string): TrainingServeVerdict {
  if ((module.dataSource as string) !== 'simulation') {
    return { servable: false, reason: 'production_data_forbidden' };
  }
  if (!module.contentApproved) return { servable: false, reason: 'content_not_approved' };
  if (module.role !== learnerRole && module.role !== 'all') {
    return { servable: false, reason: 'role_mismatch' };
  }
  return {
    servable: true,
    simulationBadgeAr: 'بيانات تجريبية للتدريب — ليست بيانات إنتاج',
    simulationBadgeEn: 'Simulation data for training — not production data',
  };
}

export interface QuizResult {
  moduleId: string;
  contentVersion: number;
  answered: number;
  correct: number;
  scorePercent: number;
  passed: boolean;
}

export function gradeTrainingQuiz(
  module: TrainingModule,
  answers: Record<string, string>,
): QuizResult {
  let correct = 0;
  for (const q of module.quiz) {
    if (answers[q.questionId] === q.correctOptionId) correct++;
  }
  const total = module.quiz.length;
  const scorePercent = total === 0 ? 100 : Math.round((correct / total) * 100);
  return {
    moduleId: module.moduleId,
    contentVersion: module.contentVersion,
    answered: Object.keys(answers).length,
    correct,
    scorePercent,
    passed: scorePercent >= module.passScorePercent,
  };
}

export interface TrainingProgress {
  learnerId: string;
  completedModuleIds: string[];
  /** Who may see this progress: the learner, or a permitted supervisor. */
  visibleTo: (viewerId: string, viewerPermissions: string[]) => boolean;
}

export function trainingProgress(
  learnerId: string,
  results: Array<{ moduleId: string; passed: boolean }>,
): TrainingProgress {
  const completed = [...new Set(results.filter((r) => r.passed).map((r) => r.moduleId))];
  return {
    learnerId,
    completedModuleIds: completed,
    visibleTo: (viewerId, viewerPermissions) =>
      viewerId === learnerId || viewerPermissions.includes('training.progress.read'),
  };
}

/** A training answer must never leak a production record reference. */
export function trainingAnswerLeakCheck(answerText: string, productionRecordIds: string[]): {
  clean: boolean;
  leakedIds: string[];
} {
  const leakedIds = productionRecordIds.filter((id) => id.length > 0 && answerText.includes(id));
  return { clean: leakedIds.length === 0, leakedIds };
}
