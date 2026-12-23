import { registerLogin } from '../sessionManager';
import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { User } from '../models/User';

const router = Router();
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

/**
 * ยืนยันตัวตนผ่าน Google OAuth (ID Token หรือ Access Token)
 * หากเป็นผู้ใช้ใหม่จะสร้างบัญชีในระบบ หากมีอยู่แล้วจะอัปเดตข้อมูลและส่งกลับสถานะผู้ใช้
 */
router.post('/google', async (req, res) => {
  try {
    const { credential, accessToken } = req.body;

    if (!credential && !accessToken) {
      return res.status(400).json({ error: 'No credential or access token provided' });
    }

    let googleId: string;
    let email: string;
    let name: string | undefined;
    let picture: string | undefined;

    if (credential) {
      // ตรวจสอบความถูกต้องของ Google ID Token
      const ticket = await client.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      });

      const payload = ticket.getPayload();
      if (!payload) {
        return res.status(400).json({ error: 'Invalid Google token' });
      }

      googleId = payload.sub;
      email = payload.email || '';
      name = payload.name;
      picture = payload.picture;
    } else {
      // ตรวจสอบผ่าน Google UserInfo API กรณีได้รับ accessToken
      const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!userInfoRes.ok) {
        return res.status(400).json({ error: 'Invalid Google access token' });
      }

      const payload = await userInfoRes.json();
      googleId = payload.sub;
      email = payload.email || '';
      name = payload.name;
      picture = payload.picture;
    }

    if (!email || !googleId) {
      return res.status(400).json({ error: 'Email or Google ID not found in token' });
    }

    // ตรวจสอบสิทธิ์ Admin จาก ADMIN_EMAILS
    const adminEmails = (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const isAdminEmail = adminEmails.includes(email.trim().toLowerCase());

    // ค้นหาผู้ใช้จาก googleId หรือ email
    let user = await User.findOne({
      $or: [{ googleId }, { email }]
    });

    if (!user) {
      // สร้างผู้ใช้ใหม่ในระบบ
      user = await User.create({
        googleId,
        email,
        displayName: name || 'User',
        avatarUrl: picture,
        isAdmin: isAdminEmail,
      });
    } else {
      // อัปเดตข้อมูลผู้ใช้ที่มีอยู่แล้วหากมีการเปลี่ยนแปลง
      let updated = false;
      if (user.googleId !== googleId) {
        user.googleId = googleId;
        updated = true;
      }
      if (picture && user.avatarUrl !== picture) {
        user.avatarUrl = picture;
        updated = true;
      }
      if (name && user.displayName !== name) {
        user.displayName = name;
        updated = true;
      }
      if (isAdminEmail && !user.isAdmin) {
        user.isAdmin = true;
        updated = true;
      }
      if (updated) {
        await user.save();
      }
    }

    // สร้าง Session ID ใหม่ และบันทึกเซสชัน (เตะอุปกรณ์เดิมออกถ้ามี)
    const sessionId = Math.random().toString(36).substring(2) + Date.now().toString(36);
    registerLogin(user._id.toString(), sessionId);

    // ส่งคืนข้อมูลโปรไฟล์ผู้ใช้
    res.json({
      _id: user._id,
      sessionId,
      displayName: user.displayName,
      username: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl,
      coins: user.coins,
      totalGames: user.totalGames,
      totalWins: user.totalWins,
      clearedStages: user.clearedStages || [],
      isAdmin: !!user.isAdmin,
    });
  } catch (error: any) {
    console.error('Google Auth Error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * กำหนด Username สำหรับผู้ใช้ใหม่ที่เพิ่งสมัครผ่าน Google ครั้งแรก
 */
router.post('/username', async (req, res) => {
  try {
    const { userId, username } = req.body;

    if (!userId || !username) {
      return res.status(400).json({ error: 'Missing userId or username' });
    }

    // ตรวจสอบว่า Username นี้ถูกใช้งานไปแล้วหรือไม่
    const existingUser = await User.findOne({ username });
    if (existingUser) {
      return res.status(409).json({ error: 'Username is already taken' });
    }

    // บันทึก Username ลงในเอกสารผู้ใช้
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.username) {
      return res.status(400).json({ error: 'User already has a username' });
    }

    user.username = username;
    await user.save();

    res.json({ success: true, username: user.username });
  } catch (error: any) {
    console.error('Set Username Error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

export default router;
