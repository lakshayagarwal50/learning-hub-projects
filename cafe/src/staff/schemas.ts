// What goes in and what comes out, for the staff.
import { z } from 'zod';
import { email, user } from '../accounts/schemas.ts';
import { must } from '../fields.ts';

const role = z.enum(['staff', 'manager'], must('must be "staff" or "manager"'));

export const newColleague = z.strictObject({ email, role });
export const roleChange = z.strictObject({ role });
export const colleague = user.extend({ role: z.enum(['staff', 'manager']) });

export type NewColleague = z.infer<typeof newColleague>;
export type StaffRole = z.infer<typeof role>;
export type Colleague = z.infer<typeof colleague>;
