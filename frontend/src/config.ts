// The only module that reads process.env.EXPO_PUBLIC_* (spec 014 AC-3).
// Expo inlines only static member access, so each variable is read literally.

export type CognitoPoolConfig = {
  // Full https URL of the Cognito hosted-UI domain, no trailing slash.
  domain: string;
  clientId: string;
};

export type AppConfig = {
  apiUrl: string;
  useMocks: boolean;
  mapTileUrl: string;
  // Origin that serves event images (no trailing slash); null when unset (no images shown).
  imageBaseUrl: string | null;
  cognito: { user: CognitoPoolConfig; admin: CognitoPoolConfig };
};

export const DEFAULT_MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export function parseConfig(raw: {
  apiUrl?: string;
  useMocks?: string;
  mapTileUrl?: string;
  cloudfrontDomain?: string;
  imageBaseUrl?: string;
  cognitoUserDomain?: string;
  cognitoUserClientId?: string;
  cognitoAdminDomain?: string;
  cognitoAdminClientId?: string;
}): AppConfig {
  const apiUrl = (raw.apiUrl ?? '').trim().replace(/\/+$/, '');
  const useMocks = (raw.useMocks ?? '').trim() === 'true';
  const tile = (raw.mapTileUrl ?? '').trim();
  if (!useMocks && apiUrl === '') {
    throw new Error(
      'Missing required environment variable EXPO_PUBLIC_API_URL (or set EXPO_PUBLIC_USE_MOCKS=true)',
    );
  }
  const required = (name: string, value: string | undefined, isDomain = false): string => {
    let v = (value ?? '').trim();
    if (isDomain) v = v.replace(/\/+$/, '');
    if (!useMocks && v === '') {
      throw new Error(
        `Missing required environment variable ${name} (or set EXPO_PUBLIC_USE_MOCKS=true)`,
      );
    }
    return v;
  };
  const cognito = {
    user: {
      domain: required('EXPO_PUBLIC_COGNITO_USER_DOMAIN', raw.cognitoUserDomain, true),
      clientId: required('EXPO_PUBLIC_COGNITO_USER_CLIENT_ID', raw.cognitoUserClientId),
    },
    admin: {
      domain: required('EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN', raw.cognitoAdminDomain, true),
      clientId: required('EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID', raw.cognitoAdminClientId),
    },
  };
  const cfHost = (raw.cloudfrontDomain ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const override = (raw.imageBaseUrl ?? '').trim().replace(/\/+$/, '');
  const imageBaseUrl = override !== '' ? override : cfHost === '' ? null : `https://${cfHost}`;
  return {
    apiUrl,
    useMocks,
    mapTileUrl: tile === '' ? DEFAULT_MAP_TILE_URL : tile,
    imageBaseUrl,
    cognito,
  };
}

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  if (!cached) {
    cached = parseConfig({
      apiUrl: process.env.EXPO_PUBLIC_API_URL,
      useMocks: process.env.EXPO_PUBLIC_USE_MOCKS,
      mapTileUrl: process.env.EXPO_PUBLIC_MAP_TILE_URL,
      cloudfrontDomain: process.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN,
      imageBaseUrl: process.env.EXPO_PUBLIC_IMAGE_BASE_URL,
      cognitoUserDomain: process.env.EXPO_PUBLIC_COGNITO_USER_DOMAIN,
      cognitoUserClientId: process.env.EXPO_PUBLIC_COGNITO_USER_CLIENT_ID,
      cognitoAdminDomain: process.env.EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN,
      cognitoAdminClientId: process.env.EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID,
    });
  }
  return cached;
}

export function resetConfigForTests(): void {
  cached = undefined;
}
