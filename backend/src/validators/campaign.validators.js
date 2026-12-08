import { z } from 'zod';

export const CATEGORIES = ['medical', 'education', 'social', 'startup', 'environment', 'community'];

// API works in whole rupees; the DB stores paise. Service layer converts.
const rupees = z.coerce.number().int('Use whole rupees').positive('Must be greater than 0').max(100_00_00_000);

const futureDate = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date')
  .refine((s) => new Date(s) > new Date(), 'Deadline must be in the future');

export const createCampaignSchema = z.object({
  title: z.string().trim().min(6, 'Title must be at least 6 characters').max(140),
  summary: z.string().trim().min(10).max(300),
  description: z.string().trim().min(30, 'Describe the cause in at least 30 characters').max(10_000),
  category: z.enum(CATEGORIES),
  goal_amount: rupees,
  deadline: futureDate,
});

// All fields optional for edits, but at least one must be present.
export const updateCampaignSchema = createCampaignSchema.partial().refine(
  (o) => Object.keys(o).length > 0,
  'Provide at least one field to update',
);

export const rejectSchema = z.object({
  reason: z.string().trim().min(5, 'Give a brief reason').max(500),
});

export const listQuerySchema = z.object({
  status: z.string().optional(),
  category: z.enum(CATEGORIES).optional(),
  q: z.string().trim().max(140).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  offset: z.coerce.number().int().min(0).optional().default(0),
});
