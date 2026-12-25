export interface EvalRun {
  readonly signal: AbortSignal;
  readonly spend: (cost: number) => void;
}

export interface EvalPair<Answer> {
  readonly first: Answer;
  readonly second: Answer;
}

export interface EvalBaseline<Question, Answer> {
  readonly model: string;
  readonly task: (question: Question, run: EvalRun) => Promise<Answer>;
  readonly judge: (question: Question, pair: EvalPair<Answer>, run: EvalRun) => Promise<"first" | "second" | "same">;
}

export interface EvalSuite<Question, Answer> {
  readonly model: string;
  readonly trials: number;
  readonly budget: number;
  readonly timeLimitMs?: number;
  readonly parse: (item: unknown) => Question;
  readonly task: (question: Question, run: EvalRun) => Promise<Answer>;
  readonly checks: (question: Question, answer: Answer) => Readonly<Record<string, boolean>>;
  readonly judge?: (question: Question, answer: Answer, run: EvalRun) => Promise<number>;
  readonly baseline?: EvalBaseline<Question, Answer>;
  readonly judgeSetup?: string;
  readonly judgePassMark?: number;
}

export interface EvalFacts<Answer> {
  readonly answer: Answer;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly passed: boolean;
}

export interface EvalResult<Answer> extends Partial<Omit<EvalFacts<Answer>, "passed">> {
  readonly id: string;
  readonly hash: string;
  readonly trial: number;
  readonly passed: boolean;
  readonly failure?: string;
  readonly judge?: number;
  readonly winner?: "candidate" | "baseline" | "same";
  readonly preferred?: number;
  readonly baseline?: EvalFacts<Answer>;
}

export function runEvals<Question, Answer>(
  url: string,
  suite: EvalSuite<Question, Answer>,
): Promise<readonly EvalResult<Answer>[]>;
