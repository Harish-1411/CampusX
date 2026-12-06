import bcrypt from 'bcryptjs';
import { env } from '../config/env';

export const hashPassword = (plain: string) => bcrypt.hash(plain, env.BCRYPT_ROUNDS);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

// A valid hash of a throwaway value, used to keep login timing uniform for unknown e-mail addresses.
export const DUMMY_HASH = bcrypt.hashSync('campusx-timing-equaliser', env.BCRYPT_ROUNDS);
