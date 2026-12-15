import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { imageQuestionBank, type ImageOptionAsset } from "./imageTest/questionBank";
import { supabase, supabaseConfigError } from "./lib/supabase";

type TestType = "alphabet" | "numbers" | "image";
type Level = 1 | 2 | 3;
type Screen = "home" | "levels" | "intro" | "test" | "results" | "analytics";
type AuthMode = "sign-in" | "sign-up" | "reset-password" | "update-password";
type Status = "correct" | "incorrect" | "missed";
type AssessmentPhase = "stimulus" | "response";

type Position = { row: number; col: number };
type LetterEffect = "still" | "blink" | "shake" | "mirror";
type Question = {
  id: string;
  prompt: string;
  answer: string;
  positions?: Position[];
  effects?: LetterEffect[];
  image?: {
    bankId: string;
    targetPath: string;
    options: ImageOptionAsset[];
    correctAnswerIds: string[];
    requiredSelections: 4;
  };
};
type Response = {
  questionId: string;
  prompt: string;
  expected: string;
  submitted: string | null;
  status: Status;
  responseTimeMs: number | null;
  alignment: UnitMatch[];
  displayedOptionIds?: string[];
  correctOptionIds?: string[];
  selectedOptionIds?: string[];
  correctPieces?: number;
  incorrectPieces?: number;
  timedOut?: boolean;
};
type UnitMatch = {
  expected: string | null;
  submitted: string | null;
  correct: boolean;
};
type Session = {
  id: string;
  test: TestType;
  level: Level;
  trial: number;
  questions: Question[];
  responses: Response[];
  current: number;
  currentSelections?: string[];
  phase: AssessmentPhase;
  startedAt: number;
  deadline: number;
};
type Trial = {
  id: string;
  test: TestType;
  level: Level;
  trial: number;
  completedAt: string;
  questions: Question[];
  responses: Response[];
  stats: Stats;
};
type Stats = {
  correct: number;
  incorrect: number;
  missed: number;
  accuracy: number;
  incorrectRate: number;
  missRate: number;
  combinedErrorRate: number;
  medianMs: number | null;
  answeredRate: number;
  correctUnits: number;
  totalUnits: number;
  averageCorrectPieces: number | null;
  averageIncorrectPieces: number | null;
};
type AssessmentAttemptRow = {
  id: string;
  test_type: "alphabet" | "numbers";
  level: Level;
  trial_number: number;
  completed_at: string;
  responses: Response[];
};
type PendingAttempt = {
  userId: string;
  trial: Trial;
};

const TOTAL = 10;
const TRIALS_KEY = "synapse-trials-v1";
const SESSION_KEY = "synapse-session-v1";
const PENDING_ATTEMPTS_KEY = "synapse-pending-attempts-v1";
const LEGACY_OWNER_KEY = "synapse-legacy-owner-v1";
const STIMULUS_SECONDS = 5;
const RESPONSE_SECONDS = 7;
const TEST_LABELS: Record<TestType, string> = {
  alphabet: "ALPHABET",
  numbers: "NUMBERS",
  image: "IMAGE RECONSTRUCTION",
};

function stimulusSeconds(test: TestType, level: Level) {
  if (test === "alphabet" && level === 3) return STIMULUS_SECONDS + 1;
  if (test === "alphabet" && level === 2) return STIMULUS_SECONDS + 1;
  return STIMULUS_SECONDS;
}

function isCalculationMode(test: TestType, level: Level) {
  return test === "numbers" || test === "image";
}

function responseSeconds(test: TestType, level: Level) {
  if (test === "image") return 20;
  if (test === "numbers" && level === 1) return 10;
  if (test === "numbers" && level === 3) return 17;
  return isCalculationMode(test, level) ? 15 : RESPONSE_SECONDS;
}

function initialPhase(test: TestType, level: Level): AssessmentPhase {
  return isCalculationMode(test, level) ? "response" : "stimulus";
}

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function shuffle<T>(items: T[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(0, i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generatePositions(): Position[] {
  const cells = Array.from({ length: 20 }, (_, i) => ({
    row: Math.floor(i / 5),
    col: i % 5,
  }));
  return shuffle(cells)
    .slice(0, 8)
    .sort((a, b) => a.row - b.row || a.col - b.col);
}

function generateLetterEffects(): LetterEffect[] {
  return shuffle([
    "still",
    "blink",
    "blink",
    "shake",
    "shake",
    "shake",
    "mirror",
    "mirror",
  ] as LetterEffect[]);
}

function hasRequiredLetterEffectCounts(effects?: LetterEffect[]) {
  return (
    effects?.filter((effect) => effect === "still").length === 1 &&
    effects.filter((effect) => effect === "blink").length === 2 &&
    effects.filter((effect) => effect === "shake").length === 3 &&
    effects.filter((effect) => effect === "mirror").length === 2
  );
}

function alphabetQuestion(level: Level): Question {
  const prompt = Array.from({ length: 8 }, () => String.fromCharCode(65 + randomInt(0, 25))).join(
    "",
  );
  return {
    id: randomId(),
    prompt,
    answer: prompt,
    positions: level > 1 ? generatePositions() : undefined,
    effects: level === 3 ? generateLetterEffects() : undefined,
  };
}

type Token = number | "+" | "-" | "×" | "÷" | "(" | ")";

function evaluateArithmetic(expression: string): number | null {
  const tokens: Token[] = [];
  const compact = expression.replace(/\s/g, "");
  let i = 0;
  while (i < compact.length) {
    if (/\d/.test(compact[i])) {
      let value = "";
      while (i < compact.length && /\d/.test(compact[i])) value += compact[i++];
      tokens.push(Number(value));
    } else if ("+-×÷()".includes(compact[i])) {
      tokens.push(compact[i] as Token);
      i++;
    } else {
      return null;
    }
  }
  let cursor = 0;
  const primary = (): number | null => {
    const token = tokens[cursor++];
    if (typeof token === "number") return token;
    if (token === "(") {
      const value = addSubtract();
      if (tokens[cursor++] !== ")") return null;
      return value;
    }
    return null;
  };
  const multiplyDivide = (): number | null => {
    let value = primary();
    if (value === null) return null;
    while (tokens[cursor] === "×" || tokens[cursor] === "÷") {
      const op = tokens[cursor++];
      const right = primary();
      if (right === null || (op === "÷" && (right === 0 || value % right !== 0))) return null;
      value = op === "×" ? value * right : value / right;
      if (!Number.isInteger(value)) return null;
    }
    return value;
  };
  const addSubtract = (): number | null => {
    let value = multiplyDivide();
    if (value === null) return null;
    while (tokens[cursor] === "+" || tokens[cursor] === "-") {
      const op = tokens[cursor++];
      const right = multiplyDivide();
      if (right === null) return null;
      value = op === "+" ? value + right : value - right;
    }
    return value;
  };
  const result = addSubtract();
  return cursor === tokens.length && result !== null && Number.isInteger(result) ? result : null;
}

function levelTwoQuestion(): Question {
  while (true) {
    const twoDigitCount = randomInt(1, 2);
    const terms = shuffle([
      ...Array.from({ length: twoDigitCount }, () => randomInt(10, 99)),
      ...Array.from({ length: 4 - twoDigitCount }, () => randomInt(1, 9)),
    ]);
    const operators = shuffle(["+", "-", Math.random() > 0.5 ? "+" : "-"] as ("+" | "-")[]);
    let total = terms[0];
    let valid = true;
    for (let i = 1; i < terms.length; i++) {
      total = operators[i - 1] === "+" ? total + terms[i] : total - terms[i];
      if (total <= 0) {
        valid = false;
        break;
      }
    }
    if (valid && total > 0 && total < 110) {
      const prompt = terms
        .map((term, index) => (index ? `${operators[index - 1]} ${term}` : `${term}`))
        .join(" ");
      return { id: randomId(), prompt, answer: String(total) };
    }
  }
}

function levelThreeQuestion(index: number): Question {
  while (true) {
    let prompt = "";
    if (index % 4 === 0) {
      let divisor = randomInt(2, 9);
      let quotient = randomInt(2, 9);
      while (divisor * quotient < 10) {
        divisor = randomInt(2, 9);
        quotient = randomInt(2, 9);
      }
      prompt = `(${divisor * quotient} ÷ ${divisor}) × ${randomInt(2, 9)} + ${randomInt(1, 9)}`;
    } else if (index % 4 === 1) {
      prompt = `${randomInt(10, 99)} + (${randomInt(2, 9)} × ${randomInt(2, 9)}) - ${randomInt(1, 9)}`;
    } else if (index % 4 === 2) {
      let divisor = randomInt(2, 9);
      let quotient = randomInt(2, 9);
      while (divisor * quotient < 10) {
        divisor = randomInt(2, 9);
        quotient = randomInt(2, 9);
      }
      prompt = `(${divisor * quotient} ÷ ${divisor}) + (${randomInt(2, 9)} × ${randomInt(2, 9)})`;
    } else {
      const twoDigit = randomInt(10, 99);
      const subtract = randomInt(1, 9);
      const multiplier = randomInt(2, 9);
      const divisor = randomInt(2, 9);
      prompt = `(${twoDigit} - ${subtract}) × ${multiplier} ÷ ${divisor}`;
    }
    const answer = evaluateArithmetic(prompt);
    const numericLiterals = prompt.match(/\d+/g)?.map(Number) ?? [];
    const twoDigitLiterals = numericLiterals.filter((value) => value >= 10 && value <= 99);
    if (
      numericLiterals.length === 4 &&
      twoDigitLiterals.length === 1 &&
      numericLiterals.every((value) => value >= 1 && value <= 99) &&
      answer !== null &&
      answer > 0 &&
      answer < 500
    )
      return { id: randomId(), prompt, answer: String(answer) };
  }
}

function numberQuestion(level: Level, index: number): Question {
  if (level === 3) {
    const twoDigitCount = randomInt(1, 2);
    const terms = shuffle([
      ...Array.from({ length: twoDigitCount }, () => randomInt(10, 99)),
      ...Array.from({ length: 4 - twoDigitCount }, () => randomInt(1, 9)),
    ]);
    return {
      id: randomId(),
      prompt: terms.join(" + "),
      answer: String(terms.reduce((sum, value) => sum + value, 0)),
    };
  }
  return level === 2 ? levelTwoQuestion() : levelThreeQuestion(index);
}

function imageQuestions(level: Level): Question[] {
  return shuffle(imageQuestionBank.filter((question) => question.level === level)).map(
    (bankQuestion) => {
      const distractor = shuffle(bankQuestion.distractors)[0];
      const options = shuffle([...bankQuestion.correctPieces, distractor]);
      return {
        id: `${bankQuestion.id}-${randomId()}`,
        prompt: bankQuestion.id,
        answer: [...bankQuestion.correctAnswerIds].sort().join("|"),
        image: {
          bankId: bankQuestion.id,
          targetPath: bankQuestion.targetPath,
          options,
          correctAnswerIds: bankQuestion.correctAnswerIds,
          requiredSelections: bankQuestion.requiredSelections,
        },
      };
    },
  );
}

function generateQuestions(test: TestType, level: Level): Question[] {
  if (test === "image") return imageQuestions(level);
  const questions: Question[] = [];
  const seen = new Set<string>();
  while (questions.length < TOTAL) {
    const question =
      test === "alphabet" ? alphabetQuestion(level) : numberQuestion(level, questions.length);
    if (!seen.has(question.prompt)) {
      seen.add(question.prompt);
      questions.push(question);
    }
  }
  return questions;
}

function alignAnswer(expected: string, submitted: string | null): UnitMatch[] {
  const target = expected.split("");
  const input = (submitted ?? "").split("");
  const rows = target.length + 1;
  const cols = input.length + 1;
  const distance = Array.from({ length: rows }, () => Array(cols).fill(0));
  for (let row = 0; row < rows; row++) distance[row][0] = row;
  for (let col = 0; col < cols; col++) distance[0][col] = col;
  for (let row = 1; row < rows; row++) {
    for (let col = 1; col < cols; col++) {
      const substitution = target[row - 1] === input[col - 1] ? 0 : 1;
      distance[row][col] = Math.min(
        distance[row - 1][col] + 1,
        distance[row][col - 1] + 1,
        distance[row - 1][col - 1] + substitution,
      );
    }
  }
  const alignment: UnitMatch[] = [];
  let row = target.length;
  let col = input.length;
  while (row > 0 || col > 0) {
    if (
      row > 0 &&
      col > 0 &&
      distance[row][col] ===
        distance[row - 1][col - 1] + (target[row - 1] === input[col - 1] ? 0 : 1)
    ) {
      alignment.unshift({
        expected: target[row - 1],
        submitted: input[col - 1],
        correct: target[row - 1] === input[col - 1],
      });
      row--;
      col--;
    } else if (row > 0 && distance[row][col] === distance[row - 1][col] + 1) {
      alignment.unshift({
        expected: target[row - 1],
        submitted: null,
        correct: false,
      });
      row--;
    } else {
      alignment.unshift({
        expected: null,
        submitted: input[col - 1],
        correct: false,
      });
      col--;
    }
  }
  return alignment;
}

function withAlignment(response: Omit<Response, "alignment"> & { alignment?: UnitMatch[] }) {
  return {
    ...response,
    alignment: response.alignment ?? alignAnswer(response.expected, response.submitted),
  } as Response;
}

function calculateStats(responses: Response[]): Stats {
  const correct = responses.filter((r) => r.status === "correct").length;
  const incorrect = responses.filter((r) => r.status === "incorrect").length;
  const missed = responses.filter((r) => r.status === "missed").length;
  const alignment = responses.flatMap(
    (response) => response.alignment ?? alignAnswer(response.expected, response.submitted),
  );
  const correctUnits = alignment.filter((unit) => unit.correct).length;
  const totalUnits = alignment.length;
  const pieceResponses = responses.filter(
    (response) =>
      typeof response.correctPieces === "number" && typeof response.incorrectPieces === "number",
  );
  const averageCorrectPieces = pieceResponses.length
    ? Math.round(
        (pieceResponses.reduce((sum, response) => sum + (response.correctPieces ?? 0), 0) /
          pieceResponses.length) *
          100,
      ) / 100
    : null;
  const averageIncorrectPieces = pieceResponses.length
    ? Math.round(
        (pieceResponses.reduce((sum, response) => sum + (response.incorrectPieces ?? 0), 0) /
          pieceResponses.length) *
          100,
      ) / 100
    : null;
  const times = responses
    .map((r) => r.responseTimeMs)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  const medianMs = times.length
    ? Math.round(times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2)
    : null;
  return {
    correct,
    incorrect,
    missed,
    accuracy: totalUnits ? Math.round((correctUnits / totalUnits) * 1000) / 10 : 0,
    incorrectRate: incorrect * 10,
    missRate: missed * 10,
    combinedErrorRate: (incorrect + missed) * 10,
    medianMs,
    answeredRate: (correct + incorrect) * 10,
    correctUnits,
    totalUnits,
    averageCorrectPieces,
    averageIncorrectPieces,
  };
}

function loadTrials(): Trial[] {
  try {
    const stored: Trial[] = JSON.parse(localStorage.getItem(TRIALS_KEY) || "[]");
    return stored.map((trial) => {
      const responses = trial.responses.map(withAlignment);
      return { ...trial, responses, stats: calculateStats(responses) };
    });
  } catch {
    return [];
  }
}

function loadPendingAttempts(): PendingAttempt[] {
  try {
    const stored: PendingAttempt[] = JSON.parse(localStorage.getItem(PENDING_ATTEMPTS_KEY) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function savePendingAttempts(attempts: PendingAttempt[]) {
  localStorage.setItem(PENDING_ATTEMPTS_KEY, JSON.stringify(attempts));
}

function toAttemptRow(trial: Trial, userId: string) {
  if (trial.test === "image") {
    throw new Error("Image attempts are not included in Supabase sync.");
  }
  return {
    id: trial.id,
    user_id: userId,
    test_type: trial.test,
    level: trial.level,
    trial_number: trial.trial,
    completed_at: trial.completedAt,
    responses: trial.responses,
  };
}

function fromAttemptRow(row: AssessmentAttemptRow): Trial {
  const responses = row.responses.map(withAlignment);
  return {
    id: row.id,
    test: row.test_type,
    level: row.level,
    trial: row.trial_number,
    completedAt: row.completed_at,
    questions: [],
    responses,
    stats: calculateStats(responses),
  };
}

async function loadUserTrials(userId: string): Promise<Trial[]> {
  if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is unavailable.");

  const localTrials = loadTrials();
  const legacyOwner = localStorage.getItem(LEGACY_OWNER_KEY);
  const canImportLegacy = !legacyOwner || legacyOwner === userId;
  if (!legacyOwner) localStorage.setItem(LEGACY_OWNER_KEY, userId);

  const legacyTrials = canImportLegacy ? localTrials.filter((trial) => trial.test !== "image") : [];
  const pending = loadPendingAttempts().filter((attempt) => attempt.userId === userId);
  const attempts = [
    ...new Map(
      [...legacyTrials, ...pending.map((attempt) => attempt.trial)].map((trial) => [
        trial.id,
        trial,
      ]),
    ).values(),
  ];

  if (attempts.length) {
    const { error } = await supabase.from("assessment_attempts").upsert(
      attempts.map((trial) => toAttemptRow(trial, userId)),
      { onConflict: "id", ignoreDuplicates: true },
    );
    if (error) throw error;

    savePendingAttempts(loadPendingAttempts().filter((attempt) => attempt.userId !== userId));
    if (canImportLegacy && legacyTrials.length) {
      localStorage.setItem(
        TRIALS_KEY,
        JSON.stringify(localTrials.filter((trial) => trial.test === "image")),
      );
    }
  }

  const { data, error } = await supabase
    .from("assessment_attempts")
    .select("id, test_type, level, trial_number, completed_at, responses")
    .eq("user_id", userId)
    .order("completed_at", { ascending: true });
  if (error) throw error;

  const cloudTrials = ((data ?? []) as AssessmentAttemptRow[]).map(fromAttemptRow);
  const imageTrials = loadTrials().filter((trial) => trial.test === "image");
  return [...cloudTrials, ...imageTrials];
}

function loadSession(): Session | null {
  try {
    let stored = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!stored) return null;
    stored.responses = (stored.responses ?? []).map(withAlignment);
    if (isCalculationMode(stored.test, stored.level)) {
      stored.phase = "response";
      stored.deadline = stored.startedAt + responseSeconds(stored.test, stored.level) * 1000;
    }
    if (stored.test === "alphabet" && stored.level === 3) {
      stored.questions = stored.questions.map((question: Question) => ({
        ...question,
        effects: hasRequiredLetterEffectCounts(question.effects)
          ? question.effects
          : generateLetterEffects(),
      }));
    }
    if (!stored.phase) {
      const startedAt = Date.now();
      stored = {
        ...stored,
        phase: "stimulus",
        startedAt,
        deadline: startedAt + stimulusSeconds(stored.test, stored.level) * 1000,
      };
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(stored));
    return stored;
  } catch {
    return null;
  }
}

function formatMs(value: number | null) {
  return value === null ? "—" : `${value.toLocaleString()} ms`;
}

function AuthScreen({
  mode,
  onModeChange,
  email,
  onEmailChange,
  password,
  onPasswordChange,
  onSubmit,
  busy,
  error,
  message,
  disabled,
}: {
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  email: string;
  onEmailChange: (value: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  busy: boolean;
  error: string | null;
  message: string | null;
  disabled: boolean;
}) {
  const isRecovery = mode === "reset-password";
  const isUpdatingPassword = mode === "update-password";
  const title =
    mode === "sign-up"
      ? "Create Account"
      : isRecovery
        ? "Reset Password"
        : isUpdatingPassword
          ? "Choose a New Password"
          : "Log In";
  return (
    <main className="page auth-page">
      <h1>{title}</h1>
      <form className="auth-form" onSubmit={onSubmit}>
        {!isUpdatingPassword && (
          <>
            <label htmlFor="account-email">EMAIL ADDRESS</label>
            <input
              id="account-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => onEmailChange(event.target.value)}
              disabled={busy || disabled}
            />
          </>
        )}
        {!isRecovery && (
          <>
            <label htmlFor="account-password">
              {isUpdatingPassword ? "NEW PASSWORD" : "PASSWORD"}
            </label>
            <input
              id="account-password"
              type="password"
              autoComplete={
                isUpdatingPassword
                  ? "new-password"
                  : mode === "sign-up"
                    ? "new-password"
                    : "current-password"
              }
              minLength={8}
              required
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
              disabled={busy || disabled}
            />
          </>
        )}
        <button className="primary-button" type="submit" disabled={busy || disabled}>
          {busy
            ? "PLEASE WAIT..."
            : mode === "sign-in"
              ? "SIGN IN"
              : mode === "sign-up"
                ? "CREATE ACCOUNT"
                : mode === "reset-password"
                  ? "SEND RESET LINK"
                  : "UPDATE PASSWORD"}
        </button>
      </form>
      {mode === "sign-in" && (
        <div className="auth-links">
          <button type="button" className="text-link" onClick={() => onModeChange("sign-up")}>
            CREATE ACCOUNT
          </button>
          <button
            type="button"
            className="text-link"
            onClick={() => onModeChange("reset-password")}
          >
            FORGOT PASSWORD?
          </button>
        </div>
      )}
      {mode === "sign-up" && (
        <button type="button" className="text-link auth-links" onClick={() => onModeChange("sign-in")}>
          ALREADY HAVE AN ACCOUNT? SIGN IN
        </button>
      )}
      {isRecovery && (
        <button type="button" className="text-link auth-links" onClick={() => onModeChange("sign-in")}>
          BACK TO SIGN IN
        </button>
      )}
      {message && (
        <p className="auth-message" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}

function AppMessage({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <main className="page auth-page">
      <p className="eyebrow">SYNAPSE / SUPABASE</p>
      <h1>{title}</h1>
      <p className="auth-description" role="alert">
        {message}
      </p>
      {actionLabel && onAction && (
        <button className="primary-button" type="button" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </main>
  );
}

function Header({
  onHome,
  onAnalytics,
  compact = false,
}: {
  onHome: () => void;
  onAnalytics?: () => void;
  compact?: boolean;
}) {
  return (
    <header className={`site-header ${compact ? "site-header--compact" : ""}`}>
      <button className="wordmark" onClick={onHome} aria-label="Go back">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 12H5M11 6l-6 6 6 6" />
        </svg>
      </button>
      {onAnalytics && (
        <button className="text-link" onClick={onAnalytics}>
          ANALYTICS
        </button>
      )}
    </header>
  );
}

function Home({
  onSelect,
  onAnalytics,
  onSignOut,
}: {
  onSelect: (test: TestType) => void;
  onAnalytics: () => void;
  onSignOut: () => void;
}) {
  return (
    <main className="home">
      <div className="home-top">
        <h1>SYNAPSE</h1>
        <div className="home-account">
          <button className="text-link" onClick={onAnalytics}>
            ANALYTICS
          </button>
          <button className="text-link" onClick={onSignOut}>
            SIGN OUT
          </button>
        </div>
      </div>
      <div className="selection-grid">
        <button className="selection" onClick={() => onSelect("alphabet")}>
          <strong>ALPHABET</strong>
        </button>
        <button className="selection" onClick={() => onSelect("numbers")}>
          <strong>NUMBERS</strong>
        </button>
        <button className="selection" onClick={() => onSelect("image")}>
          <strong>IMAGE</strong>
        </button>
      </div>
    </main>
  );
}

function LevelSelection({
  test,
  trials,
  onSelect,
  onHome,
  onAnalytics,
}: {
  test: TestType;
  trials: Trial[];
  onSelect: (level: Level) => void;
  onHome: () => void;
  onAnalytics: () => void;
}) {
  return (
    <>
      <Header onHome={onHome} onAnalytics={trials.length ? onAnalytics : undefined} />
      <main className="page">
        <div className="page-title">
          <h1>{TEST_LABELS[test]}</h1>
        </div>
        <div className="level-grid">
          {([1, 2, 3] as Level[]).map((level) => {
            return (
              <button key={level} className="level-option" onClick={() => onSelect(level)}>
                <strong style={{ margin: "auto" }}>LEVEL 0{level}</strong>
              </button>
            );
          })}
        </div>
      </main>
    </>
  );
}

function Intro({
  test,
  level,
  trial,
  onStart,
  onBack,
  onHome,
}: {
  test: TestType;
  level: Level;
  trial: number;
  onStart: () => void;
  onBack: () => void;
  onHome: () => void;
}) {
  const instruction =
    test === "image"
      ? "Choose any 4 to complete the shape."
      : test === "alphabet"
        ? level === 1
          ? "Reproduce the eight characters in order."
          : "Read left to right, going top to bottom."
        : "Enter the final numerical answer.";
  return (
    <>
      <Header onHome={onBack} />
      <main className="intro page">
        <div>
          <h1>{instruction}</h1>
          {test === "image" ? (
            <p>10 questions · {responseSeconds(test, level)} seconds each</p>
          ) : isCalculationMode(test, level) ? (
            <p>10 questions · {responseSeconds(test, level)} seconds to calculate each answer</p>
          ) : (
            <p>
              10 questions · {stimulusSeconds(test, level)} seconds to memorise ·{" "}
              {responseSeconds(test, level)} seconds to answer
            </p>
          )}
        </div>
        <div className="action-row">
          <button className="primary-button" onClick={onStart}>
            START
          </button>
        </div>
      </main>
    </>
  );
}

function Timer({ remaining, total }: { remaining: number; total: number }) {
  return (
    <div className="timer" aria-label={`${Math.ceil(remaining)} seconds remaining`}>
      <span>{Math.ceil(remaining).toString().padStart(2, "0")}</span>
      <div className="timer-track">
        <i style={{ width: `${Math.max(0, (remaining / total) * 100)}%` }} />
      </div>
    </div>
  );
}

function QuestionRenderer({
  question,
  test,
  level,
}: {
  question: Question;
  test: TestType;
  level: Level;
}) {
  if (test === "numbers") return <div className="math-stimulus">{question.prompt}</div>;
  if (level === 1)
    return (
      <div className="line-stimulus">
        {question.prompt.split("").map((letter, i) => (
          <span key={`${letter}-${i}`}>{letter}</span>
        ))}
      </div>
    );
  return (
    <div className="scatter">
      {question.prompt.split("").map((letter, i) => {
        const position = question.positions![i];
        const effect = level === 3 ? (question.effects?.[i] ?? "still") : "still";
        return (
          <span
            key={`${letter}-${i}`}
            className={`letter-effect--${effect}`}
            style={{
              gridRow: position.row + 1,
              gridColumn: position.col + 1,
              animationDelay: `${i * 90}ms`,
            }}
          >
            {letter}
          </span>
        );
      })}
    </div>
  );
}

function ShapeSvg({
  targetPath,
  option,
  label,
}: {
  targetPath: string;
  option?: ImageOptionAsset;
  label: string;
}) {
  const viewBox =
    option?.kind === "crop" && option.crop
      ? `${option.crop.x} ${option.crop.y} ${option.crop.width} ${option.crop.height}`
      : "0 0 400 400";
  return (
    <svg
      className="shape-svg"
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
    >
      {option?.kind === "triangle" ? (
        <polygon points={option.points} transform="scale(2)" />
      ) : (
        <path d={targetPath} />
      )}
    </svg>
  );
}

function ImageAssessment({
  session,
  remaining,
  selectedOptions,
  onToggle,
  onSubmit,
  onExit,
}: {
  session: Session;
  remaining: number;
  selectedOptions: string[];
  onToggle: (optionId: string) => void;
  onSubmit: () => void;
  onExit: () => void;
}) {
  const question = session.questions[session.current];
  const image = question.image!;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (selectedOptions.length === image.requiredSelections) onSubmit();
  };
  return (
    <main className="image-assessment">
      <div className="assessment-meta image-assessment-meta">
        <div className="assessment-identity">
          <button type="button" onClick={onExit}>
            EXIT TEST
          </button>
        </div>
        <div className="image-question-status">
          <span>
            {(session.current + 1).toString().padStart(2, "0")} / {TOTAL}
          </span>
          <Timer remaining={remaining} total={responseSeconds("image", session.level)} />
        </div>
      </div>
      <div className="image-progress" aria-hidden="true">
        <i style={{ width: `${((session.current + 1) / TOTAL) * 100}%` }} />
      </div>
      <form className="image-question" onSubmit={submit}>
        <div className="image-target">
          <ShapeSvg targetPath={image.targetPath} label="Complete target shape" />
        </div>
        <p>Choose any 4 to complete the shape.</p>
        <div className="image-options">
          {image.options.map((option) => {
            const selected = selectedOptions.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                className={`image-option ${selected ? "image-option--selected" : ""}`}
                onClick={() => onToggle(option.id)}
                aria-pressed={selected}
                aria-label={selected ? "Deselect image piece" : "Select image piece"}
              >
                <ShapeSvg targetPath={image.targetPath} option={option} label="Image piece" />
              </button>
            );
          })}
        </div>
        <button
          className="image-submit"
          type="submit"
          disabled={selectedOptions.length !== image.requiredSelections}
        >
          SUBMIT
        </button>
      </form>
    </main>
  );
}

function Assessment({
  session,
  remaining,
  answer,
  setAnswer,
  selectedImageOptions,
  onImageToggle,
  onSubmit,
  onExit,
}: {
  session: Session;
  remaining: number;
  answer: string;
  setAnswer: (answer: string) => void;
  selectedImageOptions: string[];
  onImageToggle: (optionId: string) => void;
  onSubmit: () => void;
  onExit: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const question = session.questions[session.current];
  useEffect(() => {
    if (session.phase === "response") inputRef.current?.focus();
  }, [session.current, session.phase]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (answer.trim()) onSubmit();
  };
  if (session.test === "image") {
    return (
      <ImageAssessment
        session={session}
        remaining={remaining}
        selectedOptions={selectedImageOptions}
        onToggle={onImageToggle}
        onSubmit={onSubmit}
        onExit={onExit}
      />
    );
  }
  const calculationMode = isCalculationMode(session.test, session.level);
  return (
    <main className={`assessment ${calculationMode ? "assessment--calculation" : ""}`}>
      <div className="assessment-meta">
        <div className="assessment-identity">
          <button type="button" onClick={onExit}>
            EXIT TEST
          </button>
        </div>
        <Timer
          remaining={remaining}
          total={
            session.phase === "stimulus"
              ? stimulusSeconds(session.test, session.level)
              : responseSeconds(session.test, session.level)
          }
        />
      </div>
      <div className="stimulus-area">
        {(session.phase === "stimulus" || calculationMode) && (
          <QuestionRenderer question={question} test={session.test} level={session.level} />
        )}
      </div>
      {session.phase === "response" ? (
        <form className="answer-form" onSubmit={submit}>
          <input
            ref={inputRef}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            inputMode={session.test === "numbers" ? "numeric" : "text"}
            autoCapitalize={session.test === "alphabet" ? "characters" : "none"}
            autoComplete="off"
            spellCheck={false}
            aria-label="Answer"
            maxLength={session.test === "alphabet" ? 20 : 8}
          />
          <button type="submit" disabled={!answer.trim()}>
            ENTER
          </button>
        </form>
      ) : (
        <div className="answer-space" aria-hidden="true" />
      )}
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Results({
  trial,
  onRepeat,
  onAnalytics,
  onLevels,
  onHome,
}: {
  trial: Trial;
  onRepeat: () => void;
  onAnalytics: () => void;
  onLevels: () => void;
  onHome: () => void;
}) {
  const { stats } = trial;
  return (
    <>
      <Header onHome={onHome} onAnalytics={onAnalytics} />
      <main className="page results">
        <div className="page-title">
          <p>
            COMPLETE / {TEST_LABELS[trial.test]} / LEVEL 0{trial.level} / ATTEMPT{" "}
            {trial.trial.toString().padStart(2, "0")}
          </p>
          <h1>RESULTS</h1>
        </div>
        <div className="metrics-grid">
          <Metric label="TOTAL QUESTIONS" value="10" />
          <Metric label="CORRECT" value={stats.correct} />
          <Metric label="INCORRECT" value={stats.incorrect} />
          <Metric label="MISSED" value={stats.missed} />
          <Metric label="ACCURACY" value={`${stats.accuracy}%`} />
          <Metric label="ACCURATE UNITS" value={`${stats.correctUnits} / ${stats.totalUnits}`} />
          <Metric label="MEDIAN RESPONSE" value={formatMs(stats.medianMs)} />
          <Metric label="COMBINED ERROR" value={`${stats.combinedErrorRate}%`} />
          {trial.test === "image" && (
            <>
              <Metric label="AVG. CORRECT PIECES" value={stats.averageCorrectPieces ?? "—"} />
              <Metric label="AVG. INCORRECT PIECES" value={stats.averageIncorrectPieces ?? "—"} />
            </>
          )}
        </div>
        <div className="action-row results-actions">
          <button className="primary-button" onClick={onRepeat}>
            NEXT ATTEMPT
          </button>
          <button className="secondary-button" onClick={onAnalytics}>
            ANALYTICS
          </button>
          <button className="secondary-button" onClick={onLevels}>
            LEVELS
          </button>
        </div>
      </main>
    </>
  );
}

type Series = {
  name: string;
  values: (number | null)[];
  dash?: string;
  marker: "circle" | "square" | "diamond";
  color: string;
};

function Graph({
  number,
  title,
  subtitle,
  series,
  max,
  suffix = "",
  valueFormatter,
  showValues = false,
}: {
  number: string;
  title: string;
  subtitle: string;
  series: Series[];
  max?: number;
  suffix?: string;
  valueFormatter?: (value: number) => string;
  showValues?: boolean;
}) {
  const allValues = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const ceiling = max ?? Math.max(1, ...allValues) * 1.15;
  const x = Array.from({ length: TOTAL }, (_, index) => 66 + index * 58);
  const y = (value: number) => 210 - (value / ceiling) * 160;
  const format = valueFormatter ?? ((value: number) => `${Math.round(value)}${suffix}`);
  return (
    <section className="graph">
      <div className="graph-heading">
        <span>{number}</span>
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
      {allValues.length ? (
        <>
          <svg viewBox="0 0 620 260" role="img" aria-label={title}>
            {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
              <g key={tick}>
                <line x1="55" x2="600" y1={210 - tick * 160} y2={210 - tick * 160} />
                <text x="48" y={214 - tick * 160} textAnchor="end">
                  {format(ceiling * tick)}
                </text>
              </g>
            ))}
            <line className="axis" x1="55" x2="600" y1="210" y2="210" />
            {x.map((position, index) => (
              <text key={position} className="x-label" x={position} y="235" textAnchor="middle">
                Q{(index + 1).toString().padStart(2, "0")}
              </text>
            ))}
            {series.map((item) => {
              const points = item.values
                .map((value, index) => (value === null ? null : `${x[index]},${y(value)}`))
                .filter(Boolean)
                .join(" ");
              return (
                <g key={item.name} style={{ color: item.color }}>
                  {points.includes(" ") && <polyline points={points} strokeDasharray={item.dash} />}
                  {item.values.map((value, index) => {
                    if (value === null) return null;
                    const cx = x[index];
                    const cy = y(value);
                    return (
                      <g key={index}>
                        <title>
                          {item.name}, Question {index + 1}: {format(value)}
                        </title>
                        {item.marker === "circle" && <circle cx={cx} cy={cy} r="4" />}
                        {item.marker === "square" && (
                          <rect x={cx - 4} y={cy - 4} width="8" height="8" />
                        )}
                        {item.marker === "diamond" && (
                          <rect
                            x={cx - 4}
                            y={cy - 4}
                            width="8"
                            height="8"
                            transform={`rotate(45 ${cx} ${cy})`}
                          />
                        )}
                        {showValues && (
                          <text className="point-value" x={cx} y={cy - 11} textAnchor="middle">
                            {format(value)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
          <div className="legend">
            {series.map((item) => (
              <span key={item.name}>
                <i className={`legend-${item.marker}`} style={{ borderColor: item.color }} />{" "}
                {item.name}
              </span>
            ))}
          </div>
        </>
      ) : (
        <div className="empty-graph">NO ATTEMPT DATA</div>
      )}
    </section>
  );
}

function ResponseHistory({ trials }: { trials: Trial[] }) {
  const imageHistory = trials[0]?.test === "image";
  return (
    <section className="history">
      <div className="history-heading">
        <span>05</span>
        <div>
          <h2>TEST ANSWER HISTORY</h2>
          <p>
            {imageHistory
              ? "Selected pieces have a heavier border. Strips show correct and incorrect pieces."
              : "Bold characters were recalled in the correct sequence position."}
          </p>
        </div>
      </div>
      {trials.length ? (
        <div className="history-trials">
          {trials.map((trial) => (
            <div className="history-trial" key={trial.id}>
              <h3>ATTEMPT {trial.trial.toString().padStart(2, "0")}</h3>
              <div className="history-list">
                {trial.responses.map((response, index) => {
                  if (trial.test === "image") {
                    const question = trial.questions.find(
                      (item) => item.id === response.questionId,
                    );
                    if (!question?.image) return null;
                    return (
                      <div className="image-review-row" key={response.questionId}>
                        <div className="image-review-meta">
                          <span>{(index + 1).toString().padStart(2, "0")}</span>
                          <span>{response.status.toUpperCase()}</span>
                          <span>{formatMs(response.responseTimeMs)}</span>
                        </div>
                        <div className="image-review-content">
                          <div className="image-review-target">
                            <ShapeSvg targetPath={question.image.targetPath} label="Target shape" />
                          </div>
                          <div className="image-review-options">
                            {question.image.options.map((option) => {
                              const correct = question.image!.correctAnswerIds.includes(option.id);
                              const selected = response.selectedOptionIds?.includes(option.id);
                              return (
                                <div
                                  className={`image-review-option ${
                                    selected ? "image-review-option--selected" : ""
                                  }`}
                                  key={option.id}
                                >
                                  <div>
                                    <ShapeSvg
                                      targetPath={question.image!.targetPath}
                                      option={option}
                                      label="Reviewed image piece"
                                    />
                                  </div>
                                  <i
                                    className={
                                      correct ? "review-strip--correct" : "review-strip--wrong"
                                    }
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  }
                  const alignment =
                    response.alignment ?? alignAnswer(response.expected, response.submitted);
                  return (
                    <div className="history-row" key={response.questionId}>
                      <span className="history-number">
                        {(index + 1).toString().padStart(2, "0")}
                      </span>
                      <div className="history-prompt">
                        <small>STIMULUS</small>
                        <span>{response.prompt}</span>
                      </div>
                      <div className="history-response">
                        <small>RESPONSE</small>
                        <span aria-label={response.submitted ?? "Missed"}>
                          {alignment.map((unit, unitIndex) => {
                            const character = unit.submitted ?? "—";
                            return unit.correct ? (
                              <strong key={unitIndex}>{character}</strong>
                            ) : (
                              <i key={unitIndex}>{character}</i>
                            );
                          })}
                        </span>
                      </div>
                      <div className="history-units">
                        <small>ACCURATE</small>
                        <span>
                          {alignment.filter((unit) => unit.correct).length} / {alignment.length}
                        </span>
                      </div>
                      <div className="history-time">
                        <small>RESPONSE TIME</small>
                        <span>{formatMs(response.responseTimeMs)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-history">NO ATTEMPT DATA</div>
      )}
    </section>
  );
}

function Analytics({
  trials,
  initialTest,
  initialLevel,
  onHome,
  onLevels,
  onReset,
  onExport,
}: {
  trials: Trial[];
  initialTest: TestType;
  initialLevel: Level;
  onHome: () => void;
  onLevels: (test: TestType) => void;
  onReset: () => void;
  onExport: () => void;
}) {
  const [test, setTest] = useState<TestType>(initialTest);
  const [level, setLevel] = useState<Level>(initialLevel);
  const selected = trials
    .filter((trial) => trial.test === test && trial.level === level)
    .sort((a, b) => a.trial - b.trial);
  const selectedImageResponses = selected.flatMap((trial) =>
    trial.responses.filter(
      (response) =>
        typeof response.correctPieces === "number" && typeof response.incorrectPieces === "number",
    ),
  );
  const imagePieceAverage = (key: "correctPieces" | "incorrectPieces") =>
    selectedImageResponses.length
      ? Math.round(
          (selectedImageResponses.reduce((sum, response) => sum + (response[key] ?? 0), 0) /
            selectedImageResponses.length) *
            100,
        ) / 100
      : null;
  const colors = ["#000000", "#4f5fa8", "#a05252"];
  const markers: Series["marker"][] = ["circle", "square", "diamond"];
  const unitAccuracy = (response: Response) => {
    const alignment = response.alignment ?? alignAnswer(response.expected, response.submitted);
    return alignment.length
      ? (alignment.filter((unit) => unit.correct).length / alignment.length) * 100
      : 0;
  };
  const trialSeries = (
    getValue: (response: Response, question: number, trial: Trial) => number | null,
  ): Series[] =>
    selected.map((trial, trialIndex) => ({
      name: `ATTEMPT ${trial.trial}`,
      values: Array.from({ length: TOTAL }, (_, question) => {
        const response = trial.responses[question];
        return response ? getValue(response, question, trial) : null;
      }),
      marker: markers[trialIndex % markers.length],
      color: colors[trialIndex % colors.length],
      dash: trialIndex === 1 ? "7 4" : trialIndex === 2 ? "2 4" : undefined,
    }));
  const responseTimeSeries = trialSeries((response) => response.responseTimeMs);
  const accuracySeries = trialSeries((response) => unitAccuracy(response));
  const errorSeries = trialSeries((response) =>
    response.status === "missed" ? 100 : 100 - unitAccuracy(response),
  );
  const baseline = selected.find((trial) => trial.trial === 1);
  const combinedSeries = trialSeries((response, question) => {
    const baselineResponse = baseline?.responses[question];
    if (!baselineResponse) return null;
    const indices: number[] = [];
    if (baselineResponse.responseTimeMs && response.responseTimeMs) {
      indices.push((baselineResponse.responseTimeMs / response.responseTimeMs) * 100);
    }
    const baselineAccuracy = unitAccuracy(baselineResponse);
    if (baselineAccuracy > 0) {
      indices.push((unitAccuracy(response) / baselineAccuracy) * 100);
    }
    if (baselineResponse.status !== "missed") {
      indices.push(response.status === "missed" ? 0 : 100);
    }
    return indices.length ? indices.reduce((sum, value) => sum + value, 0) / indices.length : null;
  });
  return (
    <>
      <Header onHome={onHome} />
      <main className="analytics page">
        <div className="analytics-top">
          <div className="page-title">
            <p>PERFORMANCE / YOUR DATA</p>
            <h1>ANALYTICS</h1>
          </div>
          <div className="filters">
            <label>
              TEST
              <select value={test} onChange={(event) => setTest(event.target.value as TestType)}>
                <option value="alphabet">ALPHABET</option>
                <option value="numbers">NUMBERS</option>
                <option value="image">IMAGE</option>
              </select>
            </label>
            <label>
              LEVEL
              <select
                value={level}
                onChange={(event) => setLevel(Number(event.target.value) as Level)}
              >
                <option value="1">LEVEL 01</option>
                <option value="2">LEVEL 02</option>
                <option value="3">LEVEL 03</option>
              </select>
            </label>
          </div>
        </div>
        {selected.length === 1 && (
          <p className="comparison-note">Complete another attempt to compare performance.</p>
        )}
        {test === "image" && selectedImageResponses.length > 0 && (
          <div className="image-analytics-metrics">
            <Metric label="AVG. CORRECT PIECES" value={imagePieceAverage("correctPieces") ?? "—"} />
            <Metric
              label="AVG. INCORRECT PIECES"
              value={imagePieceAverage("incorrectPieces") ?? "—"}
            />
          </div>
        )}
        <div className="graphs">
          <Graph
            number="01"
            title="RESPONSE TIME"
            subtitle="Response time for each question by attempt"
            series={responseTimeSeries}
            valueFormatter={(value) => `${Math.round(value).toLocaleString()}`}
          />
          <Graph
            number="02"
            title="RECOGNITION ACCURACY"
            subtitle={
              test === "image"
                ? "Correctly identified pieces for each question"
                : "Accurate characters or digits for each question"
            }
            series={accuracySeries}
            max={100}
            suffix="%"
          />
          <Graph
            number="03"
            title="ERROR + MISS RATE"
            subtitle="Inaccurate units per question; missed responses = 100%"
            series={errorSeries}
            max={100}
            suffix="%"
          />
          <Graph
            number="04"
            title="COMBINED PERFORMANCE"
            subtitle="Speed, accuracy and completion index; Attempt 01 baseline = 100"
            series={combinedSeries}
          />
        </div>
        <ResponseHistory trials={selected} />
        <div className="data-actions">
          <button onClick={onExport} disabled={!trials.length}>
            EXPORT CSV
          </button>
          <button onClick={() => onLevels(test)}>LEVELS</button>
          <button onClick={onReset} disabled={!trials.length}>
            RESET DATA
          </button>
        </div>
      </main>
    </>
  );
}

export default function App() {
  const restoredSession = useMemo(loadSession, []);
  const [screen, setScreen] = useState<Screen>(restoredSession ? "test" : "home");
  const [test, setTest] = useState<TestType>(restoredSession?.test ?? "alphabet");
  const [level, setLevel] = useState<Level>(restoredSession?.level ?? 1);
  const [trials, setTrials] = useState<Trial[]>(loadTrials);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>("sign-in");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(supabaseConfigError);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataReloadCounter, setDataReloadCounter] = useState(0);
  const [session, setSession] = useState<Session | null>(restoredSession);
  const [lastTrial, setLastTrial] = useState<Trial | null>(null);
  const [answer, setAnswer] = useState("");
  const [selectedImageOptions, setSelectedImageOptions] = useState<string[]>(
    restoredSession?.currentSelections ?? [],
  );
  const [now, setNow] = useState(Date.now());
  const submitting = useRef(false);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") setAuthMode("update-password");
      setUser(nextSession?.user ?? null);
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setAuthError(error.message);
        setUser(data.session?.user ?? null);
        setAuthLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(
          error instanceof Error ? error.message : "Could not read the sign-in session.",
        );
        setAuthLoading(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user || !supabase) {
      setTrials(loadTrials().filter((trial) => trial.test === "image"));
      setDataLoading(false);
      setDataError(null);
      return;
    }

    let active = true;
    setDataLoading(true);
    setDataError(null);
    loadUserTrials(user.id)
      .then((loadedTrials) => {
        if (!active) return;
        setTrials(loadedTrials);
        setDataLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDataError(error instanceof Error ? error.message : "Could not load assessment data.");
        setDataLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user?.id, dataReloadCounter]);

  const submitAuth = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase) {
      setAuthError(supabaseConfigError);
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    setAuthMessage(null);
    try {
      const email = authEmail.trim().toLowerCase();
      if (authMode === "sign-in") {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password: authPassword,
        });
        if (error) throw error;
      } else if (authMode === "sign-up") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password: authPassword,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        if (!data.session) {
          setAuthMessage("Check your email to confirm your new account.");
        }
      } else if (authMode === "reset-password") {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        });
        if (error) throw error;
        setAuthMessage("If an account exists for that email, a reset link is on its way.");
      } else {
        const { error } = await supabase.auth.updateUser({ password: authPassword });
        if (error) throw error;
        setAuthMode("sign-in");
        setAuthPassword("");
        setAuthMessage("Password updated. You are signed in.");
      }
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "The account request could not be completed.",
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    if (!supabase) return;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setAuthMode("sign-in");
      setAuthPassword("");
      setAuthError(null);
      setAuthMessage(null);
    } catch (error) {
      setAuthError(`Sign out failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  };

  useEffect(() => {
    if (!session || screen !== "test") return;
    const interval = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(interval);
  }, [session, screen]);

  useEffect(() => {
    if (session?.test !== "alphabet" || session.level !== 3) return;
    if (session.questions.every((question) => hasRequiredLetterEffectCounts(question.effects)))
      return;
    const updated = {
      ...session,
      questions: session.questions.map((question) => ({
        ...question,
        effects: hasRequiredLetterEffectCounts(question.effects)
          ? question.effects
          : generateLetterEffects(),
      })),
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
    setSession(updated);
  }, [session]);

  const finishResponse = async (missed = false) => {
    if (!session || submitting.current) return;
    submitting.current = true;
    const question = session.questions[session.current];
    let response: Response;
    if (session.test === "image" && question.image) {
      const selectedIds = missed ? [] : selectedImageOptions;
      const correctIds = question.image.correctAnswerIds;
      const correctPieces = selectedIds.filter((id) => correctIds.includes(id)).length;
      const incorrectPieces = selectedIds.filter((id) => !correctIds.includes(id)).length;
      const fullyCorrect =
        selectedIds.length === question.image.requiredSelections &&
        correctPieces === question.image.requiredSelections &&
        incorrectPieces === 0;
      response = {
        questionId: question.id,
        prompt: question.image.bankId,
        expected: [...correctIds].sort().join("|"),
        submitted: missed ? null : [...selectedIds].sort().join("|"),
        status: missed ? "missed" : fullyCorrect ? "correct" : "incorrect",
        responseTimeMs: missed ? null : Math.max(0, Date.now() - session.startedAt),
        alignment: correctIds.map((id) => ({
          expected: id,
          submitted: selectedIds.includes(id) ? id : null,
          correct: selectedIds.includes(id),
        })),
        displayedOptionIds: question.image.options.map((option) => option.id),
        correctOptionIds: correctIds,
        selectedOptionIds: selectedIds,
        correctPieces,
        incorrectPieces,
        timedOut: missed,
      };
    } else {
      const submitted =
        session.test === "alphabet" ? answer.toUpperCase().replace(/\s/g, "") : answer.trim();
      response = withAlignment({
        questionId: question.id,
        prompt: question.prompt,
        expected: question.answer,
        submitted: missed ? null : submitted,
        status: missed ? "missed" : submitted === question.answer ? "correct" : "incorrect",
        responseTimeMs: missed ? null : Math.max(0, Date.now() - session.startedAt),
      });
    }
    const responses = [...session.responses, response];
    setAnswer("");
    setSelectedImageOptions([]);
    if (session.current === TOTAL - 1) {
      const completed: Trial = {
        id: session.id,
        test: session.test,
        level: session.level,
        trial: session.trial,
        completedAt: new Date().toISOString(),
        questions: session.questions,
        responses,
        stats: calculateStats(responses),
      };
      localStorage.removeItem(SESSION_KEY);
      if (completed.test === "image") {
        const updated = [...trials, completed];
        setTrials(updated);
        localStorage.setItem(
          TRIALS_KEY,
          JSON.stringify(updated.filter((trial) => trial.test === "image")),
        );
      } else if (supabase && user) {
        try {
          const { error } = await supabase
            .from("assessment_attempts")
            .upsert(toAttemptRow(completed, user.id), {
              onConflict: "id",
              ignoreDuplicates: true,
            });
          if (error) throw error;
          setTrials((current) => [
            ...current.filter((trial) => trial.id !== completed.id),
            completed,
          ]);
        } catch (error) {
          const pending = loadPendingAttempts().filter(
            (attempt) => !(attempt.userId === user.id && attempt.trial.id === completed.id),
          );
          savePendingAttempts([...pending, { userId: user.id, trial: completed }]);
          setTrials((current) => [
            ...current.filter((trial) => trial.id !== completed.id),
            completed,
          ]);
          window.alert(
            `This attempt is saved on this device and will be retried after reconnecting. Supabase error: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        }
      } else {
        setDataError("Your sign-in expired. Sign in again before saving this attempt.");
        window.alert("Your sign-in expired. This attempt could not be uploaded.");
      }
      setLastTrial(completed);
      setSession(null);
      setScreen(session.test === "image" ? "results" : "analytics");
    } else {
      const startedAt = Date.now();
      const phase = initialPhase(session.test, session.level);
      const duration =
        phase === "stimulus"
          ? stimulusSeconds(session.test, session.level)
          : responseSeconds(session.test, session.level);
      const next = {
        ...session,
        responses,
        current: session.current + 1,
        currentSelections: [],
        phase,
        startedAt,
        deadline: startedAt + duration * 1000,
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      setSession(next);
      setNow(startedAt);
    }
    window.setTimeout(() => {
      submitting.current = false;
    }, 0);
  };

  const remaining = session ? Math.max(0, (session.deadline - now) / 1000) : 0;
  const beginResponse = () => {
    if (!session || session.phase !== "stimulus" || submitting.current) return;
    submitting.current = true;
    const startedAt = Date.now();
    const next: Session = {
      ...session,
      phase: "response",
      startedAt,
      deadline: startedAt + responseSeconds(session.test, session.level) * 1000,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    setSession(next);
    setNow(startedAt);
    window.setTimeout(() => {
      submitting.current = false;
    }, 0);
  };
  useEffect(() => {
    if (!session || screen !== "test" || remaining > 0) return;
    if (session.phase === "stimulus") beginResponse();
    else finishResponse(true);
  }, [remaining, session, screen]);

  const selectTest = (selected: TestType) => {
    setTest(selected);
    setScreen("levels");
  };
  const selectLevel = (selected: Level) => {
    setLevel(selected);
    setScreen("intro");
  };
  const currentTrialNumber =
    trials.filter((trial) => trial.test === test && trial.level === level).length + 1;
  const start = () => {
    const startedAt = Date.now();
    const phase = initialPhase(test, level);
    const duration =
      phase === "stimulus" ? stimulusSeconds(test, level) : responseSeconds(test, level);
    const next: Session = {
      id: randomId(),
      test,
      level,
      trial: currentTrialNumber,
      questions: generateQuestions(test, level),
      responses: [],
      current: 0,
      currentSelections: [],
      phase,
      startedAt,
      deadline: startedAt + duration * 1000,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    setSession(next);
    setAnswer("");
    setSelectedImageOptions([]);
    setNow(startedAt);
    setScreen("test");
  };
  const goHome = () => setScreen("home");
  const goLevels = (selected = test) => {
    setTest(selected);
    setScreen("levels");
  };
  const reset = async () => {
    if (!window.confirm("Delete your saved analytics and local image history?")) return;
    if (!supabase || !user) {
      window.alert("You must be signed in to delete your saved analytics.");
      return;
    }
    try {
      const { error } = await supabase.from("assessment_attempts").delete().eq("user_id", user.id);
      if (error) throw error;

      const legacyOwner = localStorage.getItem(LEGACY_OWNER_KEY);
      const otherUsersLocalTrials =
        legacyOwner && legacyOwner !== user.id
          ? loadTrials().filter((trial) => trial.test !== "image")
          : [];
      localStorage.setItem(TRIALS_KEY, JSON.stringify(otherUsersLocalTrials));
      localStorage.removeItem(SESSION_KEY);
      savePendingAttempts(loadPendingAttempts().filter((attempt) => attempt.userId !== user.id));
      if (legacyOwner === user.id) localStorage.removeItem(LEGACY_OWNER_KEY);
      setTrials([]);
      setLastTrial(null);
      setSession(null);
      setSelectedImageOptions([]);
      setScreen("home");
    } catch (error) {
      window.alert(
        `Could not delete your saved analytics: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  };
  const exitTest = () => {
    if (!window.confirm("Exit this test? The current attempt will not be saved.")) return;
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setAnswer("");
    setSelectedImageOptions([]);
    setScreen("levels");
  };
  const toggleImageOption = (optionId: string) => {
    if (!session || session.test !== "image") return;
    const nextSelections = selectedImageOptions.includes(optionId)
      ? selectedImageOptions.filter((id) => id !== optionId)
      : selectedImageOptions.length < 4
        ? [...selectedImageOptions, optionId]
        : selectedImageOptions;
    if (nextSelections === selectedImageOptions) return;
    const updated = { ...session, currentSelections: nextSelections };
    setSelectedImageOptions(nextSelections);
    setSession(updated);
    localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
  };
  const exportCsv = () => {
    const rows = [
      [
        "test",
        "level",
        "attempt",
        "completed_at",
        "question",
        "prompt",
        "expected",
        "submitted",
        "status",
        "response_time_ms",
        "accurate_units",
        "total_units",
        "displayed_option_ids",
        "correct_option_ids",
        "selected_option_ids",
        "correct_pieces",
        "incorrect_pieces",
        "timed_out",
        "accuracy_percent",
        "median_response_ms",
      ],
      ...trials.flatMap((trial) =>
        trial.responses.map((response, index) => [
          trial.test === "image" ? "Image Reconstruction" : trial.test,
          trial.level,
          trial.trial,
          trial.completedAt,
          index + 1,
          response.prompt,
          response.expected,
          response.submitted ?? "",
          response.status,
          response.responseTimeMs ?? "",
          response.alignment.filter((unit) => unit.correct).length,
          response.alignment.length,
          response.displayedOptionIds?.join("|") ?? "",
          response.correctOptionIds?.join("|") ?? "",
          response.selectedOptionIds?.join("|") ?? "",
          response.correctPieces ?? "",
          response.incorrectPieces ?? "",
          response.timedOut ?? false,
          trial.stats.accuracy,
          trial.stats.medianMs ?? "",
        ]),
      ),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `synapse-results-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (authLoading)
    return (
      <AppMessage title="Restoring your account..." message="Checking your Supabase session." />
    );
  if (authMode === "update-password" && user)
    return (
      <AuthScreen
        mode={authMode}
        onModeChange={setAuthMode}
        email={authEmail}
        onEmailChange={setAuthEmail}
        password={authPassword}
        onPasswordChange={setAuthPassword}
        onSubmit={submitAuth}
        busy={authBusy}
        error={authError}
        message={authMessage}
        disabled={!supabase}
      />
    );
  if (!supabase || !user)
    return (
      <AuthScreen
        mode={authMode}
        onModeChange={setAuthMode}
        email={authEmail}
        onEmailChange={setAuthEmail}
        password={authPassword}
        onPasswordChange={setAuthPassword}
        onSubmit={submitAuth}
        busy={authBusy}
        error={authError}
        message={authMessage}
        disabled={!supabase}
      />
    );
  if (dataLoading)
    return (
      <AppMessage
        title="Loading your analytics..."
        message="Syncing completed Alphabet and Numbers attempts."
      />
    );
  if (dataError)
    return (
      <AppMessage
        title="Could not load your analytics."
        message={`${dataError} Check that the SQL setup has been run in Supabase, then retry.`}
        actionLabel="RETRY"
        onAction={() => setDataReloadCounter((count) => count + 1)}
      />
    );

  if (screen === "home")
    return (
      <Home
        onSelect={selectTest}
        onAnalytics={() => setScreen("analytics")}
        onSignOut={signOut}
      />
    );
  if (screen === "levels")
    return (
      <LevelSelection
        test={test}
        trials={trials}
        onSelect={selectLevel}
        onHome={goHome}
        onAnalytics={() => setScreen("analytics")}
      />
    );
  if (screen === "intro")
    return (
      <Intro
        test={test}
        level={level}
        trial={currentTrialNumber}
        onStart={start}
        onBack={() => setScreen("levels")}
        onHome={goHome}
      />
    );
  if (screen === "test" && session)
    return (
      <Assessment
        session={session}
        remaining={remaining}
        answer={answer}
        setAnswer={setAnswer}
        selectedImageOptions={selectedImageOptions}
        onImageToggle={toggleImageOption}
        onSubmit={() => finishResponse(false)}
        onExit={exitTest}
      />
    );
  if (screen === "results" && lastTrial)
    return (
      <Results
        trial={lastTrial}
        onRepeat={() => setScreen("intro")}
        onAnalytics={() => setScreen("analytics")}
        onLevels={() => setScreen("levels")}
        onHome={goHome}
      />
    );
  return (
    <Analytics
      trials={trials}
      initialTest={test}
      initialLevel={level}
      onHome={goHome}
      onLevels={goLevels}
      onReset={reset}
      onExport={exportCsv}
    />
  );
}
