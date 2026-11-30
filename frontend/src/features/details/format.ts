import type { Address, Money } from '../../api/types';

export function formatMoney({ amount, currency }: Money): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(amount / 100);
}

export function formatAddress(address: Address): string[] {
  return [address.street, `${address.zip} ${address.city}`, address.country];
}
