import { z } from 'zod';

export const RoleSchema = z.enum(['OWNER', 'CASHIER', 'WAITER', 'KITCHEN']);
export type Role = z.infer<typeof RoleSchema>;

export const DietaryTypeSchema = z.enum(['VEG', 'EGG', 'NON_VEG']);
export type DietaryType = z.infer<typeof DietaryTypeSchema>;

export const SpiceLevelSchema = z.enum(['MILD', 'MEDIUM', 'SPICY', 'EXTRA_SPICY']);
export type SpiceLevel = z.infer<typeof SpiceLevelSchema>;

export const TaxModeSchema = z.enum(['REGULAR_5', 'COMPOSITION', 'SPECIFIED_18']);

export const OrderStateSchema = z.enum([
  'PENDING_APPROVAL',
  'APPROVED',
  'PREPARING',
  'READY',
  'SERVED',
  'REJECTED',
  'CANCELLED',
]);
export type OrderState = z.infer<typeof OrderStateSchema>;

export const SessionStateSchema = z.enum(['PENDING', 'OPEN', 'BILL_REQUESTED', 'PAID', 'CLOSED']);
export type SessionState = z.infer<typeof SessionStateSchema>;

export const ServiceRequestTypeSchema = z.enum(['CALL_WAITER', 'WATER', 'REQUEST_BILL']);
export type ServiceRequestType = z.infer<typeof ServiceRequestTypeSchema>;

export const RejectReasonSchema = z.enum(['OUT_OF_STOCK', 'TABLE_EMPTY', 'DUPLICATE', 'OTHER']);

export const JoinCodeSchema = z.object({
  code: z.string().regex(/^\d{4}$/, 'Enter the 4-digit table PIN'),
});

export const PhoneCheckpointSchema = z.object({
  phone: z.string().min(8, 'Enter a valid mobile number').max(20),
  countryCode: z.string().regex(/^\+\d{1,4}$/).default('+91'),
  whatsappConsent: z.boolean().default(false),
  confirmed: z.literal(true, {
    errorMap: () => ({ message: 'Please confirm your mobile number to continue.' }),
  }),
  displayName: z.string().max(60).optional(),
});

export const GuestSessionChoiceSchema = z.object({
  mode: z.enum(['START_NEW', 'JOIN_WITH_PIN']),
  pin: z.string().regex(/^\d{4}$/, 'Enter the 4-digit table PIN').optional(),
  phone: z.string().min(8).max(20),
  countryCode: z.string().regex(/^\+\d{1,4}$/).default('+91'),
  whatsappConsent: z.boolean().default(false),
  confirmed: z.literal(true, {
    errorMap: () => ({ message: 'Please confirm your mobile number to continue.' }),
  }),
  idempotencyKey: z.string().min(6).max(120).optional(),
});

export const OtpVerifySchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
});

export const CashierConfirmPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  method: z.enum(['CASH', 'CARD_POS', 'UPI_MANUAL']),
  amountPaise: z.number().int().positive(),
  cardRef: z.string().max(64).optional(),
  idempotencyKey: z.string().min(8).max(120),
  recipientPhone: z.string().max(20).optional(),
  sendWhatsApp: z.boolean().optional(),
});

export const RefundInvoiceSchema = z.object({
  amountPaise: z.number().int().positive(),
  reason: z.string().min(3).max(240),
});

export const TableUpsertSchema = z.object({
  code: z.string().regex(/^[A-Z0-9_-]{2,12}$/i, 'Code must be 2–12 letters/digits (e.g., B11)'),
  label: z.string().min(2).max(40),
  capacity: z.number().int().min(1).max(24),
  active: z.boolean().default(true),
});

export const StaffCreateSchema = z.object({
  username: z.string().regex(/^[a-zA-Z0-9._-]{3,40}$/, 'Username must be 3–40 chars (letters, digits, ., _, -)'),
  displayName: z.string().min(2).max(80),
  role: RoleSchema,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const StaffUpdateSchema = z.object({
  displayName: z.string().min(2).max(80).optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(128).optional(),
});

export const PushSubscribeSchema = z.object({
  appScope: z.enum(['kitchen', 'waiter', 'admin']),
  subscription: z.object({
    endpoint: z.string().url().max(2000),
    keys: z.object({
      p256dh: z.string().min(10).max(500),
      auth: z.string().min(6).max(200),
    }),
  }),
  soundEnabled: z.boolean().default(true),
  voiceEnabled: z.boolean().default(true),
});

export const UpdateBillingRecipientSchema = z.object({
  participantId: z.string().uuid().optional(),
  phone: z.string().min(8).max(20).optional(),
  countryCode: z.string().regex(/^\+\d{1,4}$/).default('+91'),
  whatsappConsent: z.boolean().optional(),
});

export const OrderCartItemSchema = z.object({
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().optional().nullable(),
  addonIds: z.array(z.string().uuid()).max(10).default([]),
  spiceLevel: SpiceLevelSchema.default('MEDIUM'),
  qty: z.number().int().min(1).max(20),
  cookingNote: z.string().max(140).default(''),
});

export const PlaceOrderSchema = z.object({
  idempotencyKey: z.string().min(8).max(120),
  dinerCount: z.number().int().min(1).max(20).default(2),
  note: z.string().max(140).default(''),
  items: z.array(OrderCartItemSchema).min(1).max(40),
});

export const ManualOrderSchema = z.object({
  tableId: z.string().uuid(),
  dinerCount: z.number().int().min(1).max(20).default(2),
  note: z.string().max(140).default(''),
  idempotencyKey: z.string().min(8).max(120),
  items: z.array(OrderCartItemSchema).min(1).max(40),
});

export const RejectOrderSchema = z.object({
  reason: RejectReasonSchema,
  details: z.string().max(140).optional(),
});

export const UpdateOrderQtySchema = z.object({
  qty: z.number().int().min(0).max(50),
  reason: z.string().min(2).max(140),
});

export const ServiceRequestCreateSchema = z.object({
  type: ServiceRequestTypeSchema,
});

export const MoveOrMergeTableSchema = z.object({
  sourceSessionId: z.string().uuid(),
  targetTableId: z.string().uuid(),
  mode: z.enum(['MOVE', 'MERGE']),
});

export const DiscountOrCancelSchema = z.object({
  reason: z.string().min(3).max(200),
  discountPaise: z.number().int().min(0).optional(),
});

export const StaffLoginSchema = z.object({
  username: z.string().min(2).max(60),
  password: z.string().min(4).max(128),
  totpCode: z.string().regex(/^\d{6}$/).optional(),
});

export const MenuItemUpsertSchema = z.object({
  categoryId: z.string().uuid(),
  stationId: z.string().uuid(),
  name: z.string().min(2).max(100),
  description: z.string().max(240).default(''),
  dietaryType: DietaryTypeSchema,
  basePricePaise: z.number().int().min(0).max(1000000),
  spiceDefault: SpiceLevelSchema.default('MEDIUM'),
  isPopular: z.boolean().default(false),
  soldOut: z.boolean().default(false),
  imagePath: z.string().max(300).default(''),
});

export const SettingsUpdateSchema = z.object({
  brandName: z.string().min(2).max(100).optional(),
  legalName: z.string().min(2).max(160).optional(),
  address: z.string().min(5).max(300).optional(),
  phone: z.string().max(20).optional(),
  gstin: z.string().min(5).max(20).optional(),
  fssaiNumber: z.string().min(5).max(20).optional(),
  taxMode: TaxModeSchema.optional(),
  invoicePrefix: z.string().min(1).max(3).optional(),
});

export const CloseDaySchema = z.object({
  countedCashPaise: z.number().int().min(0),
  reason: z.string().max(240).default(''),
});
