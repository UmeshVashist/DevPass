import { NextResponse } from 'next/server';
import { auth, clerkClient } from '@clerk/nextjs/server';
import crypto from 'crypto';
import { google } from 'googleapis';
import { getSheetRows, resolveSheetDetails, clearCache } from '@/lib/googleSheets';
import { encryptData, decryptData } from '@/lib/crypto';
import { decryptRecoverySecret, encryptRecoverySecret } from '@/lib/vaultRecovery';

const clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
const privateKey = process.env.GOOGLE_PRIVATE_KEY;
const sheetId = process.env.GOOGLE_SHEET_ID;

function getAuthClient() {
  const formattedKey = privateKey.replace(/\\n/g, '\n');
  return new google.auth.JWT({
    email: clientEmail,
    key: formattedKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
}

/**
 * POST: Resets the user's Master Password after Clerk OTP reverification.
 * Re-encrypts existing records if a recovery backup exists, or initializes a clean verifier.
 */
export async function POST(request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { newMasterPassword, otpCode, clerkVerified } = body;

    if (!newMasterPassword || typeof newMasterPassword !== 'string' || newMasterPassword.length < 6) {
      return NextResponse.json(
        { error: 'New master password must be at least 6 characters.' },
        { status: 400 }
      );
    }

    const client = await clerkClient();
    const user = await client.users.getUser(userId);

    // Verify OTP unless Clerk reverification already completed
    if (!clerkVerified) {
      const storedOtp = user.privateMetadata?.vaultResetOtp;
      if (!storedOtp || !otpCode) {
        return NextResponse.json(
          { error: 'OTP verification required. Please request a new OTP.' },
          { status: 400 }
        );
      }
      if (Date.now() > storedOtp.expiresAt) {
        return NextResponse.json(
          { error: 'OTP has expired. Please request a new OTP.' },
          { status: 400 }
        );
      }
      const submittedHash = crypto
        .createHash('sha256')
        .update(`${userId}::${String(otpCode).trim()}`)
        .digest('hex');

      if (submittedHash !== storedOtp.otpHash) {
        return NextResponse.json(
          { error: 'Invalid OTP code. Please check your Gmail and try again.' },
          { status: 400 }
        );
      }
    }

    const recoveryCipher = user.privateMetadata?.vaultRecoveryCipher;
    let oldMasterPassword = null;

    if (recoveryCipher) {
      try {
        oldMasterPassword = decryptRecoverySecret(recoveryCipher, userId);
      } catch (err) {
        console.warn('Could not decrypt recovery secret:', err);
      }
    }

    const allRows = await getSheetRows();
    const headers =
      allRows.length > 0
        ? allRows[0]
        : ['userId', 'id', 'title', 'url', 'username', 'password', 'isFavorite', 'createdAt'];

    const otherUsersRows = allRows.slice(1).filter((row) => row[0] !== userId);
    const userRows = allRows.slice(1).filter((row) => row[0] === userId);

    const updatedUserRows = [];
    let preservedCount = 0;

    // Re-encrypt existing records if we have the old master password recovery secret
    if (oldMasterPassword) {
      for (const row of userRows) {
        const title = row[2] || '';
        if (title === '__MASTER_VERIFIER__') continue;

        try {
          const decTitle = decryptData(row[2], oldMasterPassword);
          const decUrl = decryptData(row[3], oldMasterPassword);
          const decUsername = decryptData(row[4], oldMasterPassword);
          const decPassword = decryptData(row[5], oldMasterPassword);

          updatedUserRows.push([
            userId,
            row[1],
            encryptData(decTitle, newMasterPassword),
            encryptData(decUrl, newMasterPassword),
            encryptData(decUsername, newMasterPassword),
            encryptData(decPassword, newMasterPassword),
            row[6] || 'false',
            row[7] || '',
          ]);
          preservedCount++;
        } catch {
          // Skip rows that cannot be decrypted with oldMasterPassword
        }
      }
    }

    // Add fresh __MASTER_VERIFIER__ encrypted with the new master password
    const existingVerifier = userRows.find((r) => r[2] === '__MASTER_VERIFIER__');
    const verifierId =
      existingVerifier?.[1] ||
      'master-verifier-id-' + Math.random().toString(36).substr(2, 9);

    updatedUserRows.push([
      userId,
      verifierId,
      '__MASTER_VERIFIER__',
      'https://devpass.security',
      'master-verifier',
      encryptData('VERIFIED', newMasterPassword),
      'false',
      existingVerifier?.[7] || new Date().toISOString(),
    ]);

    const authClient = getAuthClient();
    const sheets = google.sheets({ version: 'v4', auth: authClient });
    const sheetDetails = await resolveSheetDetails(sheets);

    await sheets.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: `${sheetDetails.name}!A:H`,
    });

    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${sheetDetails.name}!A:H`,
      valueInputOption: 'USER_ENTERED',
      requestBody: {
        values: [headers, ...otherUsersRows, ...updatedUserRows],
      },
    });

    clearCache();

    // Update recovery backup with new master password and clear used OTP
    const newRecoveryCipher = encryptRecoverySecret(newMasterPassword, userId);
    await client.users.updateUserMetadata(userId, {
      privateMetadata: {
        ...user.privateMetadata,
        vaultRecoveryCipher: newRecoveryCipher,
        vaultResetOtp: null,
      },
    });

    const formattedRecords = updatedUserRows.map((row) => ({
      userId: row[0],
      id: row[1],
      title: row[2],
      url: row[3],
      username: row[4],
      password: row[5],
      isFavorite: row[6] === 'true',
      createdAt: row[7] || '',
    }));

    return NextResponse.json({
      success: true,
      preservedCount,
      records: formattedRecords,
    });
  } catch (error) {
    console.error('API reset-master failed:', error);
    return NextResponse.json(
      { error: 'Failed to reset Master Password.' },
      { status: 500 }
    );
  }
}
