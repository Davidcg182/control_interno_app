import { describe, expect, it } from 'vitest';
import { todayIn } from './today-in.ts';

describe('todayIn', () => {
  it.each([
    ['the last second of the day in Bogotá', '2026-12-10T04:59:59Z', '2026-12-09'],
    ['the first second of the next day in Bogotá', '2026-12-10T05:00:00Z', '2026-12-10'],
    ['New Year in Bogotá', '2027-01-01T05:00:00Z', '2027-01-01'],
  ])('gives the date of %s', (_case, instant, date) => {
    expect(todayIn('America/Bogota', () => new Date(instant))()).toBe(date);
  });
});
