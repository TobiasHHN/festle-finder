// AWS Signature Version 4 for S3 GET requests (feature 018). Built-in modules only.
// The path is signed exactly as it is passed in (S3 does not encode twice), so the caller must send the same bytes.
import crypto from 'node:crypto';

const sha256hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

export const EMPTY_PAYLOAD_HASH = sha256hex('');

// RFC 3986 encoding as SigV4 wants it: only A-Z a-z 0-9 - . _ ~ stay.
export function uriEncode(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function amzDateOf(now) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function canonicalQuery(query) {
  if (!query) return '';
  return query.split('&').filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)];
  }).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('&');
}

// Returns { headers, signature, canonicalRequest, stringToSign }. `headers` holds everything to send:
// the given ones plus host, x-amz-date, x-amz-content-sha256, optional x-amz-security-token, authorization.
export function signRequest({
  method, host, path, query = '', headers = {}, payloadHash = EMPTY_PAYLOAD_HASH,
  region, service = 's3', accessKeyId, secretAccessKey, sessionToken, now = new Date(),
}) {
  if (!accessKeyId || !secretAccessKey) throw new Error('credentials missing');
  const amzDate = amzDateOf(now);
  const day = amzDate.slice(0, 8);
  const all = {};
  for (const [k, v] of Object.entries(headers)) all[k.toLowerCase()] = String(v).trim().replace(/\s+/g, ' ');
  all.host = host;
  all['x-amz-content-sha256'] = payloadHash;
  all['x-amz-date'] = amzDate;
  if (sessionToken) all['x-amz-security-token'] = sessionToken;
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((n) => `${n}:${all[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [method, path, canonicalQuery(query), canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac('AWS4' + secretAccessKey, day);
  const kSigning = hmac(hmac(hmac(kDate, region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  all.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers: all, signature, canonicalRequest, stringToSign };
}
