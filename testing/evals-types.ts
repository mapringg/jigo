export type EvalRun = {
  readonly signal: AbortSignal;
  readonly spend: (cost: number) => void;
};

export type EvalPair<Answer> = {
  readonly first: Answer;
  readonly second: Answer;
};

export type EvalBaseline<Question, Answer> = {
  readonly model: string;
  readonly task: (question: Question, run: EvalRun) => Promise<Answer>;
  readonly judge: (
    question: Question,
    pair: EvalPair<Answer>,
    run: EvalRun,
  ) => Promise<"first" | "second" | "same">;
};

export type EvalSuite<Question, Answer> = {
  readonly model: string;
  readonly trials: number;
  readonly budget: number;
  readonly timeLimitMs?: number;
  readonly parse: (item: unknown) => Question;
  readonly task: (question: Question, run: EvalRun) => Promise<Answer>;
  readonly checks: (
    question: Question,
    answer: Answer,
  ) => Readonly<Record<string, boolean>>;
  readonly judge?: (
    question: Question,
    answer: Answer,
    run: EvalRun,
  ) => Promise<number>;
  readonly baseline?: EvalBaseline<Question, Answer>;
};

export type EvalFacts<Answer> = {
  readonly answer: Answer;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly passed: boolean;
};

export type EvalResult<Answer> = Partial<Omit<EvalFacts<Answer>, "passed">> & {
  readonly id: string;
  readonly hash: string;
  readonly trial: number;
  readonly passed: boolean;
  readonly failure?: string;
  readonly judge?: number;
  readonly winner?: "candidate" | "baseline" | "same";
  readonly preferred?: number;
  readonly baseline?: EvalFacts<Answer>;
};

export type Trial<Answer> = {
  -readonly [
    Key in keyof Omit<EvalResult<Answer>, "id" | "hash" | "trial">
  ]?: EvalResult<Answer>[Key];
};

export type Score = { readonly passRate: number; readonly trials: number };

export type Approved = Score & {
  readonly hash: string;
  readonly approvedAt: string;
  readonly judge?: number;
  readonly preferred?: number;
};

export type AskedQuestion = {
  readonly id: string;
  readonly hash: string;
  readonly item: unknown;
  readonly approved: Approved | undefined;
};

export type RunRecord<Answer = unknown> = {
  readonly name: string;
  readonly model: string;
  readonly baseline: string | undefined;
  readonly budget: number;
  readonly planned: Record<string, number>;
  hasFallen: boolean;
  isChecked: boolean;
  isWorse: boolean;
  broken: string[];
  readonly results: EvalResult<Answer>[];
  repeat?: {
    readonly questions: number;
    readonly cost: number;
    isStarted: boolean;
  };
  file?: string;
};

export type FinishedRun = RunRecord & {
  readonly finishedAt: string;
  readonly spent: number;
  readonly isStopped: boolean;
};
