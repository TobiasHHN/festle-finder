export function imageUrl(domain: string, key: string): string {
  return `https://${domain}/${key.replace(/^\//, '')}`;
}

export function imageUrls(domain: string | null, keys: string[]): string[] {
  if (domain === null) return [];
  return keys.map((k) => imageUrl(domain, k));
}
