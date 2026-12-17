export function imageUrl(baseUrl: string, key: string): string {
  return `${baseUrl}/${key.replace(/^\//, '')}`;
}

export function imageUrls(baseUrl: string | null, keys: string[]): string[] {
  if (baseUrl === null) return [];
  return keys.map((k) => imageUrl(baseUrl, k));
}
