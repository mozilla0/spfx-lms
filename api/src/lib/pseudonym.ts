import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

/**
 * Externe Dienste (SCORM) erhalten nie Namen oder E-Mail-Adressen, nur stabile Pseudonyme.
 * Die Zuordnung zur Person bleibt in der eigenen Datenbank.
 */
function hmac(value: string): string {
  return createHmac('sha256', config.pseudonymSecret).update(value).digest('base64url').slice(0, 24);
}

export function learnerId(oid: string): string {
  return `l-${hmac(`learner:${oid}`)}`;
}

/** Eine Registrierung pro Person und Lektion – deterministisch, damit sie wiederverwendet wird. */
export function registrationId(oid: string, lessonId: number): string {
  return `r-${hmac(`registration:${oid}:${lessonId}`)}`;
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
