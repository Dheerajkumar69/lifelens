import test from 'node:test';
import assert from 'node:assert/strict';

import {
  estimatePasswordStrength,
  MIN_PASSWORD_LENGTH,
  validatePasswordPolicy,
} from '../src/utils/passwordStrength.ts';

test('validatePasswordPolicy enforces 10+ chars and digit/symbol', () => {
  assert.equal(MIN_PASSWORD_LENGTH, 10);
  assert.equal(validatePasswordPolicy('Short1!').valid, false);
  assert.equal(validatePasswordPolicy('OnlyLettersLong').valid, false);
  assert.equal(validatePasswordPolicy('ValidPass10').valid, true);
  assert.equal(validatePasswordPolicy('ValidPass!!').valid, true);
});

test('estimatePasswordStrength scores weak vs strong passwords accurately', () => {
  const empty = estimatePasswordStrength('');
  assert.equal(empty.score, 0);

  const weak = estimatePasswordStrength('password123');
  assert.ok(weak.score <= 2);

  const strong = estimatePasswordStrength('Tr0ub4dor&3#Quantum!');
  assert.ok(strong.score >= 3);
  assert.ok(strong.entropyBits > weak.entropyBits);
});
