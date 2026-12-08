import { z } from 'zod';

// Self-registration is limited to these roles; administrator/auditor are assigned, never self-granted.
export const SELF_REGISTER_ROLES = ['contributor', 'campaign_creator'];

// A short deny-list of the most common passwords (full breach-corpus checks are planned).
const COMMON = new Set([
  'password1', 'password12', 'password123', 'qwerty123', 'qwertyuiop1', '1234567890a', 'iloveyou123',
  'admin12345', 'welcome123', 'letmein123', 'abc1234567', 'passw0rd123', 'india12345', 'fundtrace1',
]);

// bcrypt only uses the first 72 BYTES — longer passwords would be silently truncated, so reject them.
export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Password must be at most 72 bytes')
  .refine((p) => /[a-zA-Z]/.test(p), 'Password must contain a letter')
  .refine((p) => /[0-9]/.test(p), 'Password must contain a number')
  .refine((p) => !COMMON.has(p.toLowerCase()), 'This password is too common');

const email = z.string().trim().toLowerCase().max(254).email('Enter a valid email');
const captcha = z.string().max(2048).optional();
const otp = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');
const recovery = z.string().trim().regex(/^[a-z0-9]{5}-[a-z0-9]{5}$/i, 'Invalid recovery code');

export const registerSchema = z
  .object({
    full_name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
    email,
    password: passwordSchema,
    role: z.enum(SELF_REGISTER_ROLES).optional().default('contributor'),
    captcha_token: captcha,
  })
  .refine((d) => !d.password.toLowerCase().includes(d.email.split('@')[0]), {
    path: ['password'],
    message: 'Password must not contain your email name',
  });

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(200),
  captcha_token: captcha,
});

export const mfaLoginSchema = z
  .object({ mfa_token: z.string().min(10).max(2048), code: otp.optional(), recovery_code: recovery.optional() })
  .refine((d) => Boolean(d.code) !== Boolean(d.recovery_code), 'Provide either a code or a recovery code');

export const mfaCodeSchema = z.object({ code: otp });

const idToken = z.string().min(100).max(4096);
export const googleSignInSchema = z.object({ id_token: idToken, role: z.enum(SELF_REGISTER_ROLES).optional() });
export const googleLinkSchema = z.object({ id_token: idToken });

export const reauthSchema = z.object({
  password: z.string().min(1).max(200).optional(),
  google_id_token: idToken.optional(),
  code: otp.optional(),
  recovery_code: recovery.optional(),
}).refine((d) => Boolean(d.password) !== Boolean(d.google_id_token), 'Provide your password or confirm with Google');

export const changePasswordSchema = z.object({ new_password: passwordSchema });
export const changeEmailSchema = z.object({ new_email: email });
