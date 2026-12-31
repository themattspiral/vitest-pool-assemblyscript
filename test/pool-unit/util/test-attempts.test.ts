import { describe, test, expect } from 'vitest';
import type { RunnerTestCase } from 'vitest';

import {
  failTestRuntimeError,
  failTestWithTimeoutError,
  resetTestForRetry,
  setTestResultForTestPrepare,
  shouldRetryTask,
  updateTestResultAfterRun,
} from '../../../src/util/vitest-tasks.js';
import type { WASMExecutorPerfTimings } from '../../../src/types/types.js';

// Per-attempt results (`result.attempts`) are what vitest 5.1+ reporters display
// for a failed test, in place of `result.errors`. These tests drive the result
// helpers in the order the runner calls them and pin what each attempt records,
// including the `fails` option, which is applied to every attempt as it ends.
// The reporter-visible effect is covered end-to-end by the meta-verify suite.

// ── Minimal test task (only the fields the result helpers read) ──

function testTask(options: { retry?: number; fails?: boolean } = {}): RunnerTestCase {
  return {
    type: 'test',
    id: 'test-id',
    name: 'a test',
    meta: {},
    retry: options.retry,
    fails: options.fails,
  } as unknown as RunnerTestCase;
}

// distinct start times and durations per attempt keep the per-attempt assertions honest
const FIRST_ATTEMPT_START = 1000;
const SECOND_ATTEMPT_START = 2000;
const THIRD_ATTEMPT_START = 3000;

const FIRST_ATTEMPT_DURATION = 11;
const SECOND_ATTEMPT_DURATION = 22;
const THIRD_ATTEMPT_DURATION = 33;

const TEST_TIMEOUT_MS = 100;
const LOG_PREFIX = '[test-attempts]';

/** Executor timings whose measured test duration (execEnd - execStart) is `duration`. */
function timingsFor(duration: number): WASMExecutorPerfTimings {
  return { fnInit: 0, execStart: 5, execEnd: 5 + duration, fnfinal: 5 + duration };
}

/** Begin the first attempt, as the runner does before executing a test. */
function beginFirstAttempt(task: RunnerTestCase, startTime: number): void {
  setTestResultForTestPrepare(task, startTime);
}

/** Begin a retry attempt, as the runner does after bumping the retry count. */
function beginRetryAttempt(task: RunnerTestCase, startTime: number): void {
  task.result!.retryCount = (task.result!.retryCount ?? 0) + 1;
  resetTestForRetry(task, startTime);
}

describe('attempt recording: attempts that run to completion', () => {
  test('a passing attempt is recorded as pass with no errors', () => {
    const task = testTask();

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.attempts).toEqual([
      {
        state: 'pass',
        errors: undefined,
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
    ]);
  });

  test('a failing attempt is recorded as fail with every error it produced', () => {
    const task = testTask();

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    const hookError = failTestRuntimeError(task, 'in beforeEach hook', 'setup broke');
    const bodyError = failTestRuntimeError(task, '', 'body broke');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.attempts).toEqual([
      {
        state: 'fail',
        errors: [hookError, bodyError],
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
    ]);
  });

  test('each retry records only its own errors, start time, duration and retry index', () => {
    const task = testTask({ retry: 2 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    const firstError = failTestRuntimeError(task, '', 'first attempt');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    beginRetryAttempt(task, SECOND_ATTEMPT_START);
    const secondError = failTestRuntimeError(task, '', 'second attempt');
    const secondSoftError = failTestRuntimeError(task, '', 'second attempt, again');
    updateTestResultAfterRun(task, SECOND_ATTEMPT_START, LOG_PREFIX, timingsFor(SECOND_ATTEMPT_DURATION));

    beginRetryAttempt(task, THIRD_ATTEMPT_START);
    const thirdError = failTestRuntimeError(task, '', 'third attempt');
    updateTestResultAfterRun(task, THIRD_ATTEMPT_START, LOG_PREFIX, timingsFor(THIRD_ATTEMPT_DURATION));

    expect(task.result!.attempts).toEqual([
      {
        state: 'fail',
        errors: [firstError],
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
      {
        state: 'fail',
        errors: [secondError, secondSoftError],
        duration: SECOND_ATTEMPT_DURATION,
        startTime: SECOND_ATTEMPT_START,
        retryIndex: 1,
        repeatIndex: 0,
      },
      {
        state: 'fail',
        errors: [thirdError],
        duration: THIRD_ATTEMPT_DURATION,
        startTime: THIRD_ATTEMPT_START,
        retryIndex: 2,
        repeatIndex: 0,
      },
    ]);

    // the test-level result still accumulates every attempt's errors and duration
    expect(task.result!.errors).toEqual([firstError, secondError, secondSoftError, thirdError]);
    expect(task.result!.duration).toBe(
      FIRST_ATTEMPT_DURATION + SECOND_ATTEMPT_DURATION + THIRD_ATTEMPT_DURATION,
    );
  });

  test('a retry that passes is recorded as pass and leaves the failed attempt intact', () => {
    const task = testTask({ retry: 1 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    const firstError = failTestRuntimeError(task, '', 'first attempt');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    beginRetryAttempt(task, SECOND_ATTEMPT_START);
    updateTestResultAfterRun(task, SECOND_ATTEMPT_START, LOG_PREFIX, timingsFor(SECOND_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('pass');
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['fail', 'pass']);
    expect(task.result!.attempts!.map(attempt => attempt.errors)).toEqual([[firstError], undefined]);
    expect(task.result!.attempts!.map(attempt => attempt.retryIndex)).toEqual([0, 1]);
  });
});

describe('attempt recording: attempts that time out', () => {
  test('a timed-out first attempt is recorded as fail with the timeout error', () => {
    const task = testTask();

    // the pool's main thread holds the test as it was when the attempt started
    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    failTestWithTimeoutError(task, FIRST_ATTEMPT_START, FIRST_ATTEMPT_DURATION, 'test', TEST_TIMEOUT_MS, LOG_PREFIX);

    expect(task.result!.errors).toHaveLength(1);
    expect(task.result!.attempts).toEqual([
      {
        state: 'fail',
        errors: [task.result!.errors![0]],
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
    ]);
  });

  test('a timeout on a test with no result yet still records the attempt', () => {
    const task = testTask();

    failTestWithTimeoutError(task, FIRST_ATTEMPT_START, FIRST_ATTEMPT_DURATION, 'test', TEST_TIMEOUT_MS, LOG_PREFIX);

    expect(task.result!.attempts).toEqual([
      {
        state: 'fail',
        errors: [task.result!.errors![0]],
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
    ]);
  });

  test('a timed-out retry records only the timeout error, after an attempt that failed normally', () => {
    const task = testTask({ retry: 1 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    const firstError = failTestRuntimeError(task, '', 'first attempt');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    beginRetryAttempt(task, SECOND_ATTEMPT_START);
    failTestWithTimeoutError(task, SECOND_ATTEMPT_START, SECOND_ATTEMPT_DURATION, 'afterEach', TEST_TIMEOUT_MS, LOG_PREFIX);

    const timeoutError = task.result!.errors![1];
    expect(task.result!.errors).toEqual([firstError, timeoutError]);
    expect(task.result!.attempts).toEqual([
      {
        state: 'fail',
        errors: [firstError],
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
      {
        state: 'fail',
        errors: [timeoutError],
        duration: SECOND_ATTEMPT_DURATION,
        startTime: SECOND_ATTEMPT_START,
        retryIndex: 1,
        repeatIndex: 0,
      },
    ]);
  });

  test('a retry that passes after a timed-out attempt is recorded as its own pass', () => {
    const task = testTask({ retry: 1 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    failTestWithTimeoutError(task, FIRST_ATTEMPT_START, FIRST_ATTEMPT_DURATION, 'test', TEST_TIMEOUT_MS, LOG_PREFIX);

    beginRetryAttempt(task, SECOND_ATTEMPT_START);
    updateTestResultAfterRun(task, SECOND_ATTEMPT_START, LOG_PREFIX, timingsFor(SECOND_ATTEMPT_DURATION));

    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['fail', 'pass']);
    expect(task.result!.attempts!.map(attempt => attempt.errors)).toEqual([
      [task.result!.errors![0]],
      undefined,
    ]);
  });
});

describe('attempt recording: `fails` is applied to each attempt', () => {
  test('a passing attempt becomes a failure carrying the expected-to-fail error', () => {
    const task = testTask({ fails: true });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('fail');
    expect(task.result!.errors).toHaveLength(1);
    expect(task.result!.errors![0]!.message).toBe('Test is expected to fail, but all assertion(s) passed');
    expect(task.result!.attempts).toEqual([
      {
        state: 'fail',
        errors: [task.result!.errors![0]],
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
    ]);
  });

  test('a failing attempt becomes a pass with its errors dropped', () => {
    const task = testTask({ fails: true });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    failTestRuntimeError(task, '', 'expected failure');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('pass');
    expect(task.result!.errors).toEqual([]);
    expect(task.result!.attempts).toEqual([
      {
        state: 'pass',
        errors: undefined,
        duration: FIRST_ATTEMPT_DURATION,
        startTime: FIRST_ATTEMPT_START,
        retryIndex: 0,
        repeatIndex: 0,
      },
    ]);
  });

  test('a timed-out attempt becomes a pass with the timeout error dropped', () => {
    const task = testTask({ fails: true });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    failTestWithTimeoutError(task, FIRST_ATTEMPT_START, FIRST_ATTEMPT_DURATION, 'test', TEST_TIMEOUT_MS, LOG_PREFIX);

    expect(task.result!.state).toBe('pass');
    expect(task.result!.errors).toEqual([]);
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['pass']);
    expect(task.result!.attempts!.map(attempt => attempt.errors)).toEqual([undefined]);
  });

  test('without the `fails` option the attempt outcome is left as it was', () => {
    const task = testTask();

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    const error = failTestRuntimeError(task, '', 'real failure');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('fail');
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['fail']);
    expect(task.result!.attempts!.map(attempt => attempt.errors)).toEqual([[error]]);
  });
});

describe('attempt recording: `fails` with retries', () => {
  // an expected failure is a pass, and a passing attempt is never retried
  test('an expected failure passes on the first attempt and leaves the retries unused', () => {
    const task = testTask({ fails: true, retry: 2 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    failTestRuntimeError(task, '', 'expected failure');
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('pass');
    expect(shouldRetryTask(task)).toBe(false);
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['pass']);
  });

  test('an expected failure by timeout passes on the first attempt and leaves the retries unused', () => {
    const task = testTask({ fails: true, retry: 2 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    failTestWithTimeoutError(task, FIRST_ATTEMPT_START, FIRST_ATTEMPT_DURATION, 'test', TEST_TIMEOUT_MS, LOG_PREFIX);

    expect(task.result!.state).toBe('pass');
    expect(shouldRetryTask(task)).toBe(false);
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['pass']);
  });

  // an unexpected pass is a failure, and a failing attempt is retried
  test('an unexpected pass is retried, and every attempt carries its own expected-to-fail error', () => {
    const task = testTask({ fails: true, retry: 1 });

    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('fail');
    expect(shouldRetryTask(task)).toBe(true);

    beginRetryAttempt(task, SECOND_ATTEMPT_START);
    updateTestResultAfterRun(task, SECOND_ATTEMPT_START, LOG_PREFIX, timingsFor(SECOND_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('fail');
    expect(shouldRetryTask(task)).toBe(false);
    expect(task.result!.errors).toHaveLength(2);
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['fail', 'fail']);
    expect(task.result!.attempts!.map(attempt => attempt.errors)).toEqual([
      [task.result!.errors![0]],
      [task.result!.errors![1]],
    ]);
    expect(task.result!.attempts!.map(attempt => attempt.retryIndex)).toEqual([0, 1]);
  });

  test('a retry that fails as expected passes, dropping only its own errors', () => {
    const task = testTask({ fails: true, retry: 2 });

    // first attempt passes unexpectedly: a failure, so it is retried
    beginFirstAttempt(task, FIRST_ATTEMPT_START);
    updateTestResultAfterRun(task, FIRST_ATTEMPT_START, LOG_PREFIX, timingsFor(FIRST_ATTEMPT_DURATION));
    const unexpectedPassError = task.result!.errors![0];

    // the retry fails as expected: a pass, which ends the test
    beginRetryAttempt(task, SECOND_ATTEMPT_START);
    failTestRuntimeError(task, '', 'expected failure');
    updateTestResultAfterRun(task, SECOND_ATTEMPT_START, LOG_PREFIX, timingsFor(SECOND_ATTEMPT_DURATION));

    expect(task.result!.state).toBe('pass');
    expect(shouldRetryTask(task)).toBe(false);
    expect(task.result!.errors).toEqual([unexpectedPassError]);
    expect(task.result!.attempts!.map(attempt => attempt.state)).toEqual(['fail', 'pass']);
    expect(task.result!.attempts!.map(attempt => attempt.errors)).toEqual([[unexpectedPassError], undefined]);
  });
});
