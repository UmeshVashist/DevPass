import { NextResponse } from 'next/server';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { encryptRecoverySecret } from '@/lib/vaultRecovery';

/**
 * POST: Stores an encrypted recovery backup of the user's master password in Clerk privateMetadata
 * so forgotten master passwords can be recovered without losing existing vault records.
 */
export async function POST(request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { masterPassword } = body;

    if (!masterPassword || typeof masterPassword !== 'string') {
      return NextResponse.json({ error: 'Master password is required.' }, { status: 400 });
    }

    const encrypted = encryptRecoverySecret(masterPassword, userId);
    const client = await clerkClient();
    await client.users.updateUserMetadata(userId, {
      privateMetadata: {
        vaultRecoveryCipher: encrypted,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Recovery backup failed:', error);
    return NextResponse.json({ error: 'Failed to save recovery backup.' }, { status: 500 });
  }
}
