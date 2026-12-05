import crypto from 'node:crypto';

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

export function isPinValid(providedPin, expectedPin) {
  if (typeof providedPin !== 'string' || providedPin.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(sha256(providedPin), sha256(expectedPin));
}
