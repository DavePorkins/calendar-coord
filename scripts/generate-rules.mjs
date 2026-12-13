import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readEnvEmail() {
  if (process.env.VITE_ALLOWED_HOST_EMAIL?.trim()) {
    return process.env.VITE_ALLOWED_HOST_EMAIL.trim();
  }
  for (const name of ['.env.local', '.env']) {
    const file = resolve(name);
    if (!existsSync(file)) continue;
    const match = readFileSync(file, 'utf8').match(/^VITE_ALLOWED_HOST_EMAIL=(.+)$/m);
    if (match?.[1]?.trim()) return match[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return '';
}

const email = readEnvEmail();
if (!email || !email.includes('@')) {
  console.error('Fehler: VITE_ALLOWED_HOST_EMAIL ist weder in .env.local noch als Umgebungsvariable gesetzt.');
  process.exit(1);
}

const template = readFileSync(resolve('firestore.rules.template'), 'utf8');
const output = template.replaceAll('__ALLOWED_HOST_EMAIL__', email);
writeFileSync(resolve('firestore.rules'), output, 'utf8');
console.log('firestore.rules erfolgreich aus firestore.rules.template erzeugt.');
