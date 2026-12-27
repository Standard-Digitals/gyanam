import { z } from 'zod';

/** What an admin may change on a lead from the Leads inbox: its status, who owns the follow-up, and when to follow up next. */

export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'] as const;

export const leadUpdateSchema = z
  .object({
    status: z.enum(LEAD_STATUSES).optional(),
    /** An admin's email (or null / empty to clear). */
    assignedTo: z.string().trim().max(120).nullable().optional(),
    /** A calendar day, YYYY-MM-DD (or null to clear). */
    nextFollowUpAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-15')
      .nullable()
      .optional(),
  })
  .refine((v) => v.status !== undefined || v.assignedTo !== undefined || v.nextFollowUpAt !== undefined, { message: 'Nothing to update' });

export type LeadUpdate = z.infer<typeof leadUpdateSchema>;

export interface LeadUpdateData {
  status?: (typeof LEAD_STATUSES)[number];
  assignedTo?: string | null;
  nextFollowUpAt?: Date | null;
}

/** The Prisma update for a validated request. Only the fields that were sent are touched. */
export function leadUpdateData(v: LeadUpdate): LeadUpdateData {
  const data: LeadUpdateData = {};
  if (v.status !== undefined) data.status = v.status;
  if (v.assignedTo !== undefined) data.assignedTo = v.assignedTo && v.assignedTo.length > 0 ? v.assignedTo : null;
  if (v.nextFollowUpAt !== undefined) data.nextFollowUpAt = v.nextFollowUpAt ? new Date(`${v.nextFollowUpAt}T00:00:00.000Z`) : null;
  return data;
}
