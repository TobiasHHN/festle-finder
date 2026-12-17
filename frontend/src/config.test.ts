import * as fs from 'fs';
import * as path from 'path';

import {
  DEFAULT_MAP_TILE_URL,
  getConfig,
  parseConfig,
  resetConfigForTests,
} from './config';

const cognitoRaw = {
  cognitoUserDomain: 'https://u.auth.eu-central-1.amazoncognito.com/',
  cognitoUserClientId: 'uid',
  cognitoAdminDomain: ' https://a.auth.eu-central-1.amazoncognito.com// ',
  cognitoAdminClientId: 'aid',
};

describe('parseConfig', () => {
  it('strips trailing slashes and whitespace from apiUrl', () => {
    expect(parseConfig({ ...cognitoRaw, apiUrl: '  https://a.example.com//  ' }).apiUrl).toBe(
      'https://a.example.com',
    );
    expect(parseConfig({ ...cognitoRaw, apiUrl: 'https://a.example.com/' }).apiUrl).toBe('https://a.example.com');
  });

  it.each([
    ['true', true],
    ['TRUE', false],
    ['1', false],
    [undefined, false],
  ])('useMocks %p -> %p', (value, expected) => {
    const cfg = parseConfig({ ...cognitoRaw, apiUrl: 'https://a.example.com', useMocks: value });
    expect(cfg.useMocks).toBe(expected);
  });

  it('defaults and overrides the tile URL', () => {
    expect(parseConfig({ useMocks: 'true' }).mapTileUrl).toBe(DEFAULT_MAP_TILE_URL);
    expect(parseConfig({ useMocks: 'true', mapTileUrl: '  ' }).mapTileUrl).toBe(DEFAULT_MAP_TILE_URL);
    expect(parseConfig({ useMocks: 'true', mapTileUrl: 'https://t/{z}/{x}/{y}.png' }).mapTileUrl).toBe(
      'https://t/{z}/{x}/{y}.png',
    );
  });

  it('throws naming the variable when not mocking and apiUrl is empty', () => {
    expect(() => parseConfig({})).toThrow(/EXPO_PUBLIC_API_URL/);
    expect(() => parseConfig({ apiUrl: ' / ', useMocks: 'false' })).toThrow(/EXPO_PUBLIC_API_URL/);
  });

  it('parses cognito config and strips trailing slashes from domains', () => {
    const cfg = parseConfig({ ...cognitoRaw, apiUrl: 'https://a.example.com' });
    expect(cfg.cognito).toEqual({
      user: { domain: 'https://u.auth.eu-central-1.amazoncognito.com', clientId: 'uid' },
      admin: { domain: 'https://a.auth.eu-central-1.amazoncognito.com', clientId: 'aid' },
    });
  });

  it.each([
    ['cognitoUserDomain', 'EXPO_PUBLIC_COGNITO_USER_DOMAIN'],
    ['cognitoUserClientId', 'EXPO_PUBLIC_COGNITO_USER_CLIENT_ID'],
    ['cognitoAdminDomain', 'EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN'],
    ['cognitoAdminClientId', 'EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID'],
  ])('throws naming %s when missing and not mocking', (key, envName) => {
    expect(() =>
      parseConfig({ ...cognitoRaw, apiUrl: 'https://a.example.com', [key]: ' ' }),
    ).toThrow(new RegExp(envName));
  });

  it('does not require cognito vars in mock mode', () => {
    expect(parseConfig({ useMocks: 'true' }).cognito.user.clientId).toBe('');
  });

  it('does not throw in mock mode with an empty URL', () => {
    expect(parseConfig({ useMocks: 'true', apiUrl: '' }).apiUrl).toBe('');
  });

  it('derives imageBaseUrl from cloudfrontDomain or null (spec 006 AC-11)', () => {
    const f = (v?: string) => parseConfig({ ...cognitoRaw, apiUrl: 'https://a.example.com', cloudfrontDomain: v }).imageBaseUrl;
    expect(f('d1.cloudfront.net')).toBe('https://d1.cloudfront.net');
    expect(f('https://d1.cloudfront.net/')).toBe('https://d1.cloudfront.net');
    expect(f('  http://d1.cloudfront.net  ')).toBe('https://d1.cloudfront.net');
    expect(f('   ')).toBeNull();
    expect(f(undefined)).toBeNull();
    expect(parseConfig({ useMocks: 'true' }).imageBaseUrl).toBeNull();
  });

  it('imageBaseUrl override wins, trimmed without trailing slashes (spec 018 AC-10)', () => {
    const f = (o?: string, cf?: string) =>
      parseConfig({ ...cognitoRaw, apiUrl: 'https://a.example.com', imageBaseUrl: o, cloudfrontDomain: cf }).imageBaseUrl;
    expect(f('  http://localhost:9000/img//  ', 'd1.cloudfront.net')).toBe('http://localhost:9000/img');
    expect(f('   ', 'd1.cloudfront.net')).toBe('https://d1.cloudfront.net');
    expect(f('http://localhost:9000')).toBe('http://localhost:9000');
  });
});

describe('getConfig', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetConfigForTests();
  });

  it('reads env lazily and memoizes until reset', () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://one.example.com/';
    process.env.EXPO_PUBLIC_COGNITO_USER_DOMAIN = 'https://u.example.com';
    process.env.EXPO_PUBLIC_COGNITO_USER_CLIENT_ID = 'uid';
    process.env.EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN = 'https://a.example.com';
    process.env.EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID = 'aid';
    delete process.env.EXPO_PUBLIC_USE_MOCKS;
    resetConfigForTests();
    const first = getConfig();
    expect(first.apiUrl).toBe('https://one.example.com');
    process.env.EXPO_PUBLIC_API_URL = 'https://two.example.com';
    expect(getConfig()).toBe(first);
    resetConfigForTests();
    expect(getConfig().apiUrl).toBe('https://two.example.com');
  });
});

describe('AC-3: single env access point', () => {
  const root = path.resolve(__dirname, '..');
  const collect = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === 'node_modules' ? [] : collect(p);
      return /\.tsx?$/.test(e.name) ? [p] : [];
    });

  it('no other source file reads process.env.EXPO_PUBLIC', () => {
    const files = [...collect(path.join(root, 'app')), ...collect(path.join(root, 'src'))].filter(
      (f) => path.basename(f) !== 'config.ts' && !/\.test\./.test(path.basename(f)),
    );
    const offenders = files.filter((f) => fs.readFileSync(f, 'utf8').includes('process.env.EXPO_PUBLIC'));
    expect(offenders).toEqual([]);
  });
});
