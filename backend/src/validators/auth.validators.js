import { z } from 'zod';

// Self-registration is limited to these roles; administrator/auditor are assigned, never self-granted.
export const SELF_REGISTER_ROLES = ['contributor', 'campaign_creator'];

export const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(200)
    .regex(/[a-zA-Z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  role: z.enum(SELF_REGISTER_ROLES).optional().default('contributor'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});
