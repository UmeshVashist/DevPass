import crypto from 'crypto';

function getDerivedKey(userId) {
  const secret = process.env.CLERK_SECRET_KEY || process.env.GOOGLE_PRIVATE_KEY || 'devpass-fallback-secret';
  return crypto.createHash('sha256').update(`${secret}::${userId}`).digest();
}

/**
 * Encrypts the user's master password on the server for zero-loss recovery after Clerk OTP verification.
 */
export function encryptRecoverySecret(masterPassword, userId) {
  const key = getDerivedKey(userId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let encrypted = cipher.update(masterPassword, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypts the stored recovery secret on the server.
 */
export function decryptRecoverySecret(payload, userId) {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  const [ivHex, authTagHex, encryptedHex] = parts;
  const key = getDerivedKey(userId);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}
