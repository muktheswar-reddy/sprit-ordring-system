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
  code: z.string().regex(/^\d{4}$/, 'Enter the 4-digit table code'),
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

export const CashierConfirmPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  method: z.enum(['CASH', 'CARD_POS']),
  amountPaise: z.number().int().positive(),
  cardRef: z.string().max(64).optional(),
  idempotencyKey: z.string().min(8).max(120),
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
