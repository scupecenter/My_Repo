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
  quiz: Array<{
    questionId: string;
    correctOptionId: string;
    optionIds: string[];
    promptAr?: string;
    promptEn?: string;
    options?: Array<{ id: string; labelAr: string; labelEn: string }>;
  }>;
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

/** AI-11.01 approved simulation catalogue served by GET /ai/training/modules.
 * Content is approved and versioned here; exercises reference simulation
 * records only, and the correct option never leaves the server. */
export const TRAINING_CATALOG: TrainingModule[] = [
  {
    moduleId: 'ask-basics',
    role: 'all',
    titleAr: 'أساسيات Ask',
    titleEn: 'Ask basics',
    contentVersion: 1,
    contentApproved: true,
    dataSource: 'simulation',
    quiz: [
      {
        questionId: 'q1',
        correctOptionId: 'cited',
        optionIds: ['cited', 'invented'],
        promptAr: 'على ماذا يجب أن تعتمد إجابة Ask؟',
        promptEn: 'What must an Ask answer rely on?',
        options: [
          { id: 'cited', labelAr: 'السجلات المقروءة مع الاستشهاد بها', labelEn: 'The records read, cited' },
          { id: 'invented', labelAr: 'معلومات عامة غير موثقة', labelEn: 'Undocumented general knowledge' },
        ],
      },
      {
        questionId: 'q2',
        correctOptionId: 'visible',
        optionIds: ['visible', 'all'],
        promptAr: 'أي سجلات يقرأ Ask للمستخدم؟',
        promptEn: 'Which records does Ask read for the caller?',
        options: [
          { id: 'visible', labelAr: 'ما يحق له رؤيته فقط', labelEn: 'Only what the caller may see' },
          { id: 'all', labelAr: 'كل السجلات دون استثناء', labelEn: 'Every record without exception' },
        ],
      },
    ],
    passScorePercent: 50,
  },
  {
    moduleId: 'ask-clarification',
    role: 'all',
    titleAr: 'التوضيح قبل التخمين',
    titleEn: 'Clarification before guessing',
    contentVersion: 1,
    contentApproved: true,
    dataSource: 'simulation',
    quiz: [
      {
        questionId: 'q1',
        correctOptionId: 'clarify',
        optionIds: ['clarify', 'guess'],
        promptAr: 'ماذا يفعل Ask عند غموض السؤال؟',
        promptEn: 'What does Ask do when a question is ambiguous?',
        options: [
          { id: 'clarify', labelAr: 'يطلب توضيحًا بخيارات', labelEn: 'Asks for clarification with options' },
          { id: 'guess', labelAr: 'يخمن المقصود', labelEn: 'Guesses what was meant' },
        ],
      },
    ],
    passScorePercent: 100,
  },
];

/** Learner view of a module: gate verdict plus quiz without correct options. */
export function publicTrainingModule(module: TrainingModule, learnerRole: string) {
  const verdict = trainingServeGate(module, learnerRole);
  if (!verdict.servable) return null;
  return {
    module_id: module.moduleId,
    title_ar: module.titleAr,
    title_en: module.titleEn,
    content_version: module.contentVersion,
    data_source: module.dataSource,
    simulation_badge_ar: verdict.simulationBadgeAr,
    simulation_badge_en: verdict.simulationBadgeEn,
    pass_score_percent: module.passScorePercent,
    quiz: module.quiz.map((q) => ({
      question_id: q.questionId,
      prompt_ar: q.promptAr ?? '',
      prompt_en: q.promptEn ?? '',
      options: q.options ?? q.optionIds.map((id) => ({ id, labelAr: id, labelEn: id })),
    })),
  };
}
