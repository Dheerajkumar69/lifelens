/**
 * Password policy validation and zxcvbn-style strength estimation for the signup UI.
 */

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

export type PasswordStrengthResult = {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  color: string;
  entropyBits: number;
  feedback: string[];
};

const COMMON_PATTERNS = ['password', 'qwerty', '123456', 'letmein', 'welcome', 'admin123', 'lifelens123'];

const STRENGTH_META: Array<{ label: PasswordStrengthResult['label']; color: string }> = [
  { label: 'Very Weak', color: '#DC2626' },
  { label: 'Weak', color: '#EA580C' },
  { label: 'Fair', color: '#D97706' },
  { label: 'Strong', color: '#16A34A' },
  { label: 'Very Strong', color: '#15803D' },
];

export function validatePasswordPolicy(password: string): { valid: boolean; error?: string } {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { valid: false, error: `Password must be at most ${MAX_PASSWORD_LENGTH} characters.` };
  }
  if (!/[0-9]|[^A-Za-z0-9]/.test(password)) {
    return { valid: false, error: 'Include at least one number or symbol.' };
  }
  return { valid: true };
}

export function estimatePasswordStrength(password: string): PasswordStrengthResult {
  if (!password) {
    return {
      score: 0,
      label: STRENGTH_META[0].label,
      color: STRENGTH_META[0].color,
      entropyBits: 0,
      feedback: [`Use at least ${MIN_PASSWORD_LENGTH} characters.`],
    };
  }

  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);

  let charsetSize = 0;
  if (hasLower) charsetSize += 26;
  if (hasUpper) charsetSize += 26;
  if (hasDigit) charsetSize += 10;
  if (hasSymbol) charsetSize += 32;
  charsetSize = Math.max(charsetSize, 1);

  const uniqueChars = new Set(password).size;
  const effectiveLen = password.length * (0.5 + 0.5 * (uniqueChars / Math.max(password.length, 1)));
  const entropyBits = Math.round(effectiveLen * Math.log2(charsetSize) * 10) / 10;

  const feedback: string[] = [];
  let penalty = 0;
  const lowered = password.toLowerCase();

  if (COMMON_PATTERNS.some((pat) => lowered.includes(pat))) {
    penalty += 25;
    feedback.push('Avoid common words or predictable sequences.');
  }
  if (/(.)\1{2,}/.test(password)) {
    penalty += 12;
    feedback.push('Avoid repeated characters.');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    feedback.push(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (!hasDigit && !hasSymbol) {
    feedback.push('Add at least one number or symbol.');
  }
  if (!hasLower || !hasUpper) {
    feedback.push('Mix uppercase and lowercase letters for extra strength.');
  }

  const adjusted = Math.max(0, entropyBits - penalty);
  let score: 0 | 1 | 2 | 3 | 4;
  if (password.length < MIN_PASSWORD_LENGTH || adjusted < 28) {
    score = 0;
  } else if (adjusted < 42) {
    score = 1;
  } else if (adjusted < 58) {
    score = 2;
  } else if (adjusted < 75) {
    score = 3;
  } else {
    score = 4;
  }

  return {
    score,
    label: STRENGTH_META[score].label,
    color: STRENGTH_META[score].color,
    entropyBits,
    feedback,
  };
}
