import { NextResponse } from 'next/server';
import { auth, clerkClient } from '@clerk/nextjs/server';
import crypto from 'crypto';
import nodemailer from 'nodemailer';

/**
 * POST: Generates a 6-digit OTP, stores its SHA-256 hash in Clerk privateMetadata,
 * and sends the OTP directly to the user's Clerk-registered Gmail via Gmail SMTP.
 */
export async function POST() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const smtpUser = process.env.GMAIL_USER || process.env.SMTP_EMAIL;
    const smtpPass = process.env.GMAIL_APP_PASSWORD || process.env.SMTP_APP_PASSWORD;

    if (!smtpUser || !smtpPass) {
      return NextResponse.json(
        {
          error:
            'Gmail SMTP is not configured. Add GMAIL_USER and GMAIL_APP_PASSWORD to DevPass/.env.local to send OTP emails.',
          code: 'SMTP_NOT_CONFIGURED',
        },
        { status: 503 }
      );
    }

    const client = await clerkClient();
    const user = await client.users.getUser(userId);
    const primaryEmail =
      user.emailAddresses?.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress ||
      user.emailAddresses?.[0]?.emailAddress;

    if (!primaryEmail) {
      return NextResponse.json(
        { error: 'No registered email address found on your Clerk account.' },
        { status: 400 }
      );
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpHash = crypto.createHash('sha256').update(`${userId}::${otp}`).digest('hex');
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

    await client.users.updateUserMetadata(userId, {
      privateMetadata: {
        ...user.privateMetadata,
        vaultResetOtp: {
          otpHash,
          expiresAt,
        },
      },
    });

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: smtpUser,
        pass: smtpPass.replace(/\s+/g, ''),
      },
    });

    await transporter.sendMail({
      from: `"DevPass Security" <${smtpUser}>`,
      to: primaryEmail,
      subject: `${otp} is your DevPass Vault Reset OTP`,
      text: `Your DevPass Master Password reset OTP is: ${otp}\n\nThis code is valid for 10 minutes. If you did not request this, please ignore this email.`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 16px; background: #fffdf9;">
          <h2 style="margin: 0 0 8px; color: #1e293b;">DevPass Vault Recovery</h2>
          <p style="margin: 0 0 20px; color: #475569; font-size: 14px;">
            Use the following 6-digit OTP to reset your DevPass Master Password:
          </p>
          <div style="text-align: center; padding: 16px; background: #eef2ff; border-radius: 12px; margin-bottom: 20px;">
            <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #4f46e5;">${otp}</span>
          </div>
          <p style="margin: 0; color: #64748b; font-size: 12px;">
            This OTP is valid for 10 minutes. Never share this code with anyone.
          </p>
        </div>
      `,
    });

    return NextResponse.json({
      success: true,
      email: primaryEmail,
    });
  } catch (error) {
    console.error('Send OTP failed:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to send OTP email.' },
      { status: 500 }
    );
  }
}
