import { z } from 'zod';
import { must } from '../fields.ts';

export const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

const time = z.string(must('must be a time, such as "09:00"')).regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time, such as "09:00"');
const wrongDay = 'must be null, or have opens and closes, such as "09:00" and "21:00"';
const day = z.strictObject({ opens: time, closes: time }, must(wrongDay)).refine(({ opens, closes }) => opens < closes, 'must open before it closes').nullable();

const days = { monday: day, tuesday: day, wednesday: day, thursday: day, friday: day, saturday: day, sunday: day };
export const week = z.strictObject(days);
export const savedWeek = z.object(days); // from the database: whatever else is there, stays there
export const openingHours = z.object({ ...days, openNow: z.boolean() });

export type Week = z.infer<typeof week>;
export type OpeningHours = z.infer<typeof openingHours>;
