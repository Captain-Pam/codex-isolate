import { expect, test } from 'vitest';
import {
  allocateNextDefaultName,
  isManagedProfileName,
  isValidProfileName
} from '../src/naming.js';

test('rejects reserved names codex and codex-isolate', () => {
  expect(isValidProfileName('codex')).toBe(false);
  expect(isValidProfileName('codex-isolate')).toBe(false);
  expect(isValidProfileName('isolate')).toBe(false);
});

test('allocates default names starting at codex2', () => {
  expect(allocateNextDefaultName([])).toBe('codex2');
});

test('accepts auto-generated managed names while explicit validation still rejects them', () => {
  expect(isManagedProfileName('codex2')).toBe(true);
  expect(isValidProfileName('codex2')).toBe(false);
});

test('accepts lowercase explicit names made of letters, digits, and hyphens', () => {
  expect(isValidProfileName('work')).toBe(true);
  expect(isValidProfileName('work-2')).toBe(true);
  expect(isValidProfileName('personal123')).toBe(true);
});

test('rejects invalid explicit names', () => {
  expect(isValidProfileName('Work')).toBe(false);
  expect(isValidProfileName('codex 2')).toBe(false);
  expect(isValidProfileName('codex_2')).toBe(false);
  expect(isValidProfileName('remove')).toBe(false);
});
