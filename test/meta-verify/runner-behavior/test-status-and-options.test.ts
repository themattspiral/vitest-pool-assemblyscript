import { describe, test, expect, beforeAll } from 'vitest';
import {
  type MetaRunResults, type TestFileResult, type ParsedCliOutput,
  loadMetaRunResults, loadParsedCliOutput, requireTestFile, requireTest, countByStatus,
  requireErrorBlock, expectErrorBlockAttempts, TEST_FILE_PREFIX,
} from '../helpers/shared.js';

const FIXTURE_PATH_PREFIX = `${TEST_FILE_PREFIX}test/assembly/`;
const SKIP_FILE = 'runner-behavior/skip.meta.test.ts';
const ONLY_FILE = 'runner-behavior/only.meta.test.ts';
const FAILS_FILE = 'runner-behavior/fails.meta.test.ts';
const RETRY_FILE = 'runner-behavior/retry.meta.test.ts';

describe('test options & result status verification', () => {
  let metaRunResults: MetaRunResults;
  let parsedCliOutput: ParsedCliOutput;

  beforeAll(async () => {
    metaRunResults = await loadMetaRunResults();
    parsedCliOutput = await loadParsedCliOutput();
  });

  describe('skip-scenarios: all tests skipped', () => {
    let file: TestFileResult;

    beforeAll(() => {
      file = requireTestFile(metaRunResults, SKIP_FILE);
    });

    test('file status is passed (all skipped = passes)', () => {
      expect(file.status).toBe('passed');
    });

    test('all 11 tests are skipped', () => {
      expect(file.assertionResults).toHaveLength(11);
      expect(countByStatus(file, 'skipped')).toBe(11);
      expect(countByStatus(file, 'passed')).toBe(0);
      expect(countByStatus(file, 'failed')).toBe(0);
    });

    test('test.skip test is skipped', () => {
      const t = requireTest(file, 'should be skipped');
      expect(t.status).toBe('skipped');
    });

    test('TestOptions.skip() test is skipped', () => {
      const t = requireTest(file, 'should also be skipped');
      expect(t.status).toBe('skipped');
    });

    test('combined test.skip + TestOptions.skip() test is skipped', () => {
      const t = requireTest(file, 'skip is idempotent: should be skipped when both `skip` function is used and option is set');
      expect(t.status).toBe('skipped');
    });

    test('test nested in describe.skip is skipped', () => {
      const t = requireTest(file, 'suite using `skip` function should be skipped regardless of options on tests in it > should be skipped because it\'s in a skipped suite');
      expect(t.status).toBe('skipped');
    });

    test('test nested in describe with TestOptions.skip() is skipped', () => {
      const t = requireTest(file, 'suite with `skip` option set should be skipped regardless of options on tests in it > nested suite should be skipped because it\'s in a skipped suite > plain - should be skipped because it\'s in a nested skipped suite');
      expect(t.status).toBe('skipped');
    });
  });

  describe('only-scenarios: only-marked tests run, rest skipped', () => {
    let file: TestFileResult;

    beforeAll(() => {
      file = requireTestFile(metaRunResults, ONLY_FILE);
    });

    test('file status is passed', () => {
      expect(file.status).toBe('passed');
    });

    test('21 total tests: 6 passed, 15 skipped', () => {
      expect(file.assertionResults).toHaveLength(21);
      expect(countByStatus(file, 'passed')).toBe(6);
      expect(countByStatus(file, 'skipped')).toBe(15);
      expect(countByStatus(file, 'failed')).toBe(0);
    });

    test('test.only runs', () => {
      const t = requireTest(file, 'test with `only` func should run');
      expect(t.status).toBe('passed');
    });

    test('TestOptions.only() runs', () => {
      const t = requireTest(file, 'should also run');
      expect(t.status).toBe('passed');
    });

    test('plain test is implicitly skipped when only exists', () => {
      const t = requireTest(file, 'plain test should be skipped in file with only');
      expect(t.status).toBe('skipped');
    });

    test('test in describe.only runs', () => {
      const t = requireTest(file, '`only` suite: should run with other onlies > plain test: should run in only suite');
      expect(t.status).toBe('passed');
    });

    test('plain sibling suite is skipped when only exists', () => {
      const t = requireTest(file, 'plain suite with same-level `only` - should be skipped > plain test: should be skipped because the suite gets set to skipped');
      expect(t.status).toBe('skipped');
    });

    test('nested describe.only runs within plain suite', () => {
      const t = requireTest(file, 'plain suite with same-level `only` and `only` nested suite - should run > `only` suite within plain suite should run with other file onlies > plain test: should run within nested suite marked only');
      expect(t.status).toBe('passed');
    });

    test('test.only within plain suite runs', () => {
      const t = requireTest(file, 'plain suite with same-level `only` and `only` sub-test - should run > `only` test within plain suite should run with other file onlies');
      expect(t.status).toBe('passed');
    });

    test('describe.skip overrides test.only inside it', () => {
      const t = requireTest(file, '`skip` suite: should have all tests skipped regardless of their options > `only` test: should be skipped because suite is skipped despite `only` function');
      expect(t.status).toBe('skipped');
    });

    test('hierarchy preserved in ancestorTitles for nested only suite test', () => {
      const t = requireTest(file, 'plain suite with same-level `only` and `only` nested suite - should run > `only` suite within plain suite should run with other file onlies > plain test: should run within nested suite marked only');
      // ancestorTitles: [filePath, outerDescribe, describe.only]
      expect(t.ancestorTitles).toHaveLength(3);
      expect(t.ancestorTitles[1]).toBe('plain suite with same-level `only` and `only` nested suite - should run');
      expect(t.ancestorTitles[2]).toBe('`only` suite within plain suite should run with other file onlies');
    });
  });

  describe('fails-scenarios: fails option behavior', () => {
    let file: TestFileResult;

    beforeAll(() => {
      file = requireTestFile(metaRunResults, FAILS_FILE);
    });

    test('file status is failed', () => {
      expect(file.status).toBe('failed');
    });

    test('8 total tests: 5 passed, 3 failed', () => {
      expect(file.assertionResults).toHaveLength(8);
      expect(countByStatus(file, 'passed')).toBe(5);
      expect(countByStatus(file, 'failed')).toBe(3);
    });

    test('passing test marked with fails reports as failure', () => {
      const t = requireTest(file, '`fails` option failure tests > should not pass with passing assertion when `fails` option is set [should fail]');
      expect(t.status).toBe('failed');

      const block = requireErrorBlock(parsedCliOutput, `${FIXTURE_PATH_PREFIX}${FAILS_FILE} > \`fails\` option failure tests > should not pass with passing assertion when \`fails\` option is set [should fail]`);
      expect(block).toContain('Test is expected to fail, but all assertion(s) passed');
    });

    test('failing test marked with fails reports as passed', () => {
      const t = requireTest(file, 'suite should pass when test within it uses `fails` option and passes > should pass with a failing assertion when `fails` option is set');
      expect(t.status).toBe('passed');
    });

    test('nested fails-failure causes file to fail', () => {
      const t = requireTest(file, 'suite that fails and will cause file suite to fail > nested suite > should fail with a passing assertion when `fails` option is set [should fail]');
      expect(t.status).toBe('failed');
      expect(t.ancestorTitles).toContain('nested suite');

      const fullTestPath = `${FIXTURE_PATH_PREFIX}${FAILS_FILE} > suite that fails and will cause file suite to fail`
        + ` > nested suite > should fail with a passing assertion when \`fails\` option is set [should fail]`;
      const block = requireErrorBlock(parsedCliOutput, fullTestPath);
      expect(block).toContain('Test is expected to fail, but all assertion(s) passed');
    });

    test('fails inheritance from suite: failing test passes due to inherited fails', () => {
      const t = requireTest(file, 'suite with `fails` set > should pass because inherited `fails` inverts the failure');
      expect(t.status).toBe('passed');
    });

    test('fails(false) override at test level', () => {
      const t = requireTest(file, 'suite with `fails` set > should fail because `fails(false)` overrides suite `fails` [should fail]');
      expect(t.status).toBe('failed');
    });
  });

  describe('retry-and-inheritance: retry counts and option inheritance', () => {
    let file: TestFileResult;

    beforeAll(() => {
      file = requireTestFile(metaRunResults, RETRY_FILE);
    });

    test('file status is failed', () => {
      expect(file.status).toBe('failed');
    });

    test('9 total tests: 4 passed, 5 failed', () => {
      expect(file.assertionResults).toHaveLength(9);
      expect(countByStatus(file, 'passed')).toBe(4);
      expect(countByStatus(file, 'failed')).toBe(5);
    });

    test('basic passing test', () => {
      const t = requireTest(file, 'just some test with project config defaults');
      expect(t.status).toBe('passed');
    });

    test('basic failing test', () => {
      const t = requireTest(file, 'failing test with project config defaults [should fail]');
      expect(t.status).toBe('failed');
      expect(t.failureMessages).toHaveLength(1);
    });

    test('retried test that passes after initial failures is reported passed', () => {
      const testName = 'retry: data reset > last attempt status is reported';
      const t = requireTest(file, testName);
      expect(t.status).toBe('passed');

      // result set still has the 2 failures also
      expect(t.failureMessages).toHaveLength(2);

      const line = parsedCliOutput.testReportOutput
        .split('\n')
        .find(l => l.includes(testName));
      expect(line).toBeDefined();
      expect(line).toContain('(retry x2)');
    });

    test('suite-level retry(5) inherited: 6 failure messages (1 initial + 5 retries)', () => {
      const t = requireTest(file, 'suite with retry different than default > should inherit this suite\'s `retry` and [should fail]');
      expect(t.status).toBe('failed');
      expect(t.failureMessages).toHaveLength(6);
    });

    test('test-level retry(3) overrides suite retry(5): 4 failure messages', () => {
      const t = requireTest(file, 'suite with retry different than default > should override suite `retry` and [should fail]');
      expect(t.status).toBe('failed');
      expect(t.failureMessages).toHaveLength(4);
    });

    test('suite-level retry(5) inherited: error block names each of the 6 attempts', async () => {
      const fullTestPath = `${FIXTURE_PATH_PREFIX}${RETRY_FILE} > suite with retry different than default`
        + ` > should inherit this suite's \`retry\` and [should fail]`;
      const block = requireErrorBlock(parsedCliOutput, fullTestPath);

      await expectErrorBlockAttempts(
        block,
        fullTestPath,
        ['initial run', '1st retry', '2nd retry', '3rd retry', '4th retry', '5th retry'],
      );
    });

    test('test-level retry(3) overrides suite retry(5): error block names each of the 4 attempts', async () => {
      const fullTestPath = `${FIXTURE_PATH_PREFIX}${RETRY_FILE} > suite with retry different than default`
        + ` > should override suite \`retry\` and [should fail]`;
      const block = requireErrorBlock(parsedCliOutput, fullTestPath);

      await expectErrorBlockAttempts(block, fullTestPath, ['initial run', '1st retry', '2nd retry', '3rd retry']);
    });

    test('retry + fails interaction: inherited retry and fails, test passes', () => {
      const t = requireTest(file, 'suite with retry different than default > nested suite with `fails` set > should get inherited retry but pass without retrying, because inherited `fails` is true');
      expect(t.status).toBe('passed');
    });

    // `fails` is applied to each attempt as it ends: the expected failure is a
    // pass, and a passing attempt is never retried — so the inherited retry(5)
    // goes unused.
    test('retry + fails interaction: an expected failure passes on the first attempt and is not retried', () => {
      // A passing fails test has no errors, so failureMessages is empty.
      // Verify the absence of retries from the CLI test report output instead,
      // where a retried test is annotated "(retry xN)".
      //
      // Note: we match by suite-qualified test name without the file path prefix
      // for this particular test case, because v3's reporters don't include both the 
      // file path and retry annotation on the same line in any config combo.
      // The suite-qualified name is unique enough across the meta suite for this not to matter.
      const suiteQualifiedName = 'suite with retry different than default > nested suite with `fails` set > should get inherited retry but pass without retrying, because inherited `fails` is true';
      const line = parsedCliOutput.testReportOutput
        .split('\n')
        .find(l => l.includes(suiteQualifiedName));
      expect(line).toBeDefined();
      expect(line).not.toContain('(retry x');
    });

    // The other direction: an unexpected pass is a failure, and a failing attempt
    // is retried — so the inherited retry(5) is used in full, each attempt failing
    // with its own expected-to-fail error (1 initial + 5 retries).
    test('retry + fails interaction: an unexpected pass is retried until retries are exhausted', async () => {
      const suiteQualifiedName = 'suite with retry different than default > nested suite with `fails` set > should use inherited retry when it passes unexpectedly, because inherited `fails` is true [should fail]';
      const t = requireTest(file, suiteQualifiedName);
      expect(t.status).toBe('failed');
      expect(t.failureMessages).toHaveLength(6);

      const line = parsedCliOutput.testReportOutput
        .split('\n')
        .find(l => l.includes(suiteQualifiedName));
      expect(line).toBeDefined();
      expect(line).toContain('(retry x5)');

      const fullTestPath = `${FIXTURE_PATH_PREFIX}${RETRY_FILE} > ${suiteQualifiedName}`;
      const block = requireErrorBlock(parsedCliOutput, fullTestPath);
      expect(block).toContain('Expected to fail, but all assertion(s) passed');

      await expectErrorBlockAttempts(
        block,
        fullTestPath,
        ['initial run', '1st retry', '2nd retry', '3rd retry', '4th retry', '5th retry'],
      );
    });

    test('fails(false) override with inherited retry: test fails with retry count', () => {
      const t = requireTest(file, 'suite with retry different than default > nested suite with `fails` set > should get inherited retry and overide `fail` to false, so that it actually [should fail]');
      expect(t.status).toBe('failed');
      expect(t.failureMessages).toHaveLength(6);
    });

    test('hierarchy preserved for deeply nested test', () => {
      const t = requireTest(file, 'suite with retry different than default > nested suite with `fails` set > should get inherited retry but pass without retrying, because inherited `fails` is true');
      expect(t.ancestorTitles).toHaveLength(3);
      expect(t.ancestorTitles[1]).toBe('suite with retry different than default');
      expect(t.ancestorTitles[2]).toBe('nested suite with `fails` set');
    });
  });
});
