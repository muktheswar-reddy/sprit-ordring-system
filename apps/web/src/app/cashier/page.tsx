import { redirect } from 'next/navigation';

/**
 * Legacy independent Cashier route removed per Master Prompt §6.
 * Safely redirects to the unified Owner & Cashier Dashboard billing view
 * (which requires authorized Owner or legacy Cashier sign-in).
 */
export default function CashierRedirectPage() {
  redirect('/admin?tab=BILLING');
}
