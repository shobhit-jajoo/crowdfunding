import { z } from 'zod';

export const createDonationSchema = z.object({
  amount: z.coerce.number().int('Use whole rupees').min(1, 'Minimum ₹1').max(100_00_00_000),
  message: z.string().trim().max(280).optional(),
  anonymous: z.coerce.boolean().optional().default(false),
});

export const verifyDonationSchema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
});
