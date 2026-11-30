import fs from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '../..');

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : walk(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

const dirs = ['api', 'features/admin', 'features/organizer', 'features/profile', 'features/auth', 'ui'];
const files = dirs.flatMap((d) => walk(path.join(root, d)));

describe('hygiene: request, upload and 015 code', () => {
  it('scans a non-trivial set of files', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(files.map((f) => [path.relative(root, f).split(path.sep).join('/'), f]))('%s has no console.* and no localStorage', (_n, f) => {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(src).not.toMatch(/\bconsole\s*\./);
    expect(src).not.toMatch(/\blocalStorage\b/);
  });
});
