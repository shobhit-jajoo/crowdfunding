import { z } from 'zod';

export const createDonationSchema = z.object({
  amount: z.coerce.number().int('Use whole rupees').min(1, 'Minimum ₹1').max(100_00_00_000),
  message: z.string().trim().max(280).optional(),
  anonymous: z.coerce.boolean().optional().default(false),
});

// Strict provider id formats (defence in depth: these values later appear in provider URL paths, even
// though the HMAC check runs first).
export const verifyDonationSchema = z.object({
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]{1,40}$/, 'invalid order id'),
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{1,40}$/, 'invalid payment id'),
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i, 'invalid signature'),
});
