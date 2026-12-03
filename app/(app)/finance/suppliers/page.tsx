import { redirect } from 'next/navigation';

/** Suppliers now live in Customers & Suppliers. */
export default function Suppliers() {
  redirect('/finance/customers?f=SUPPLIER');
}
