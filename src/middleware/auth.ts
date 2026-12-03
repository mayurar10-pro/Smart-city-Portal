import { Request, Response, NextFunction } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getUserByUid, upsertUserFromFirebase, UserRow } from '../db/queries.ts';

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: UserRow;
}

export function getAllowedAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || 'admin007@gmail.com').trim().toLowerCase();
}

export async function verifyBearerToken(req: Request): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    return await adminAuth.verifyIdToken(token);
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return null;
  }
}

export async function resolveAuthenticatedDbUser(req: Request): Promise<UserRow | null> {
  const bearerDecoded = await verifyBearerToken(req);
  if (bearerDecoded) {
    const email = bearerDecoded.email || `${bearerDecoded.uid}@users.smartcity.local`;
    const name = bearerDecoded.name || email.split('@')[0] || 'Citizen';
    const user = await upsertUserFromFirebase({
      uid: bearerDecoded.uid,
      email,
      name,
      photoUrl: bearerDecoded.picture || null,
    });
    return user;
  }

  if (req.session.firebaseUid) {
    const existing = await getUserByUid(req.session.firebaseUid);
    if (existing) {
      return existing;
    }
  }

  return null;
}

export const requireApiAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const bearerDecoded = await verifyBearerToken(req);
    if (bearerDecoded) {
      req.firebaseUser = bearerDecoded;
      const email = bearerDecoded.email || `${bearerDecoded.uid}@users.smartcity.local`;
      const name = bearerDecoded.name || email.split('@')[0] || 'Citizen';
      req.dbUser = await upsertUserFromFirebase({
        uid: bearerDecoded.uid,
        email,
        name,
        photoUrl: bearerDecoded.picture || null,
      });
      next();
      return;
    }

    if (req.session.firebaseUid) {
      const existing = await getUserByUid(req.session.firebaseUid);
      if (existing) {
        req.dbUser = existing;
        next();
        return;
      }
    }

    res.status(401).json({ error: 'Unauthorized: Missing or invalid authentication token.' });
  } catch (error) {
    console.error('API auth check failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid authentication credentials.' });
  }
};
