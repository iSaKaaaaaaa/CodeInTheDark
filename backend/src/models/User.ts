import mongoose, { Schema, Document } from 'mongoose';

/** โครงสร้างข้อมูลผู้ใช้งานในระบบ */
export interface IUser extends Document {
  googleId: string;
  displayName: string;
  username?: string;
  email: string;
  avatarUrl?: string | null;
  coins: number;
  totalGames: number;
  totalWins: number;
  walletVersion: number;
  clearedStages: string[];
  isAdmin: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    googleId: { type: String, required: true, unique: true },
    displayName: { type: String, required: true },
    username: { type: String, unique: true, sparse: true },
    email: { type: String, required: true, unique: true },
    avatarUrl: { type: String, default: null },
    coins: { type: Number, required: true, default: 0 },
    totalGames: { type: Number, required: true, default: 0 },
    totalWins: { type: Number, required: true, default: 0 },
    walletVersion: { type: Number, required: true, default: 0 },
    clearedStages: { type: [String], required: true, default: [] },
    isAdmin: { type: Boolean, required: true, default: false },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', UserSchema);
