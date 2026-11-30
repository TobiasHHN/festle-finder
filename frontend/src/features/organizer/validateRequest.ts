export type RequestInput = { displayName: string; contact: string; note: string };
export type RequestErrors = { displayName?: string; contact?: string; note?: string };

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_NEWLINE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

const len = (s: string) => Array.from(s).length;

function validEmail(s: string): boolean {
  if (s.length > 254 || /\s/.test(s) || CONTROL.test(s)) return false;
  const parts = s.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((l) => l.length > 0);
}

/** Client-side mirror of 008 AC-2. Returns German messages per invalid field. */
export function validateRequest(input: RequestInput): RequestErrors {
  const errors: RequestErrors = {};
  const displayName = input.displayName.trim();
  const contact = input.contact.trim();
  const note = input.note.trim();

  if (displayName.length === 0) errors.displayName = 'Bitte gib einen Anzeigenamen an.';
  else if (len(displayName) > 100) errors.displayName = 'Der Anzeigename darf höchstens 100 Zeichen lang sein.';
  else if (CONTROL.test(displayName)) errors.displayName = 'Der Anzeigename enthält ungültige Zeichen.';

  if (contact.length === 0) errors.contact = 'Bitte gib eine Kontakt-E-Mail an.';
  else if (!validEmail(contact)) errors.contact = 'Bitte gib eine gültige E-Mail-Adresse an.';

  if (len(note) > 500) errors.note = 'Die Notiz darf höchstens 500 Zeichen lang sein.';
  else if (CONTROL_EXCEPT_NEWLINE.test(note)) errors.note = 'Die Notiz enthält ungültige Zeichen.';

  return errors;
}
