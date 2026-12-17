import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signRequest, uriEncode, EMPTY_PAYLOAD_HASH } from '../sigv4.mjs';

// Example "GET Object" from the AWS S3 documentation (Signature Calculations for the Authorization Header).
const AWS_DOC = {
  method: 'GET',
  host: 'examplebucket.s3.amazonaws.com',
  path: '/test.txt',
  headers: { Range: 'bytes=0-9' },
  region: 'us-east-1',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  now: new Date('2013-05-24T00:00:00Z'),
};

test('matches the AWS documentation example', () => {
  const r = signRequest(AWS_DOC);
  assert.equal(r.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.equal(
    r.headers.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,'
    + ' SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,'
    + ' Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
  assert.equal(r.headers['x-amz-date'], '20130524T000000Z');
  assert.equal(r.headers['x-amz-content-sha256'], EMPTY_PAYLOAD_HASH);
});

test('session token is signed and sent', () => {
  const r = signRequest({ ...AWS_DOC, sessionToken: 'tok' });
  assert.equal(r.headers['x-amz-security-token'], 'tok');
  assert.match(r.headers.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date;x-amz-security-token,/);
  assert.notEqual(r.signature, signRequest(AWS_DOC).signature);
});

test('the signed path is the path as given; another path gives another signature', () => {
  const a = signRequest({ ...AWS_DOC, path: '/b/images/a%20b.png' });
  assert.ok(a.canonicalRequest.split('\n')[1] === '/b/images/a%20b.png');
  assert.notEqual(a.signature, signRequest({ ...AWS_DOC, path: '/b/images/a b.png' }).signature);
});

test('query is sorted; missing credentials throw', () => {
  const r = signRequest({ ...AWS_DOC, query: 'b=2&a=1' });
  assert.equal(r.canonicalRequest.split('\n')[2], 'a=1&b=2');
  assert.throws(() => signRequest({ ...AWS_DOC, accessKeyId: '' }), /credentials/);
});

test('uriEncode keeps only unreserved characters', () => {
  assert.equal(uriEncode("a b/c+d'(e)*~-._"), 'a%20b%2Fc%2Bd%27%28e%29%2A~-._');
});
