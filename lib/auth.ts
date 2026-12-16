import { cache } from "react";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { authConfig } from "./auth.config";
import { getAllPermissionIds } from "@/lib/roles";

type RoleScope = 'global' | 'gudang' | 'merger';

const AUTH_CACHE_TTL_MS = 30_000;
const MAX_AUTH_CACHE_SIZE = 500;

const userAuthCache = new Map<
  string,
  { role: string; gudangId: number | null; expiresAt: number }
>();

const roleAuthCache = new Map<
  string,
  {
    permissions: string[];
    roleScope: RoleScope;
    mergerGudangIds: number[];
    expiresAt: number;
  }
>();

export function invalidateUserAuthCache(userId?: string): void {
  if (userId) {
    userAuthCache.delete(userId);
    return;
  }
  userAuthCache.clear();
}

export function invalidateRoleAuthCache(roleId?: string): void {
  if (roleId) {
    roleAuthCache.delete(roleId);
    return;
  }
  roleAuthCache.clear();
}

const {
  handlers,
  signIn,
  signOut,
  auth: rawAuth,
} = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async session({ session, token }) {
      if (session.user) {
        const userId = token.id as string;
        session.user.id = userId;
        let role = (token.role as string) ?? "user";
        let gudangId = (token.gudangId as number | null) ?? null;
        const now = Date.now();

        try {
          if (userId) {
            const cachedUser = userAuthCache.get(userId);
            if (cachedUser && cachedUser.expiresAt > now) {
              role = cachedUser.role;
              gudangId = cachedUser.gudangId;
            } else {
              const userRec = await prisma.user.findUnique({
                where: { userId },
                select: { role: true, gudangId: true },
              });
              if (userRec) {
                role = userRec.role;
                gudangId = userRec.gudangId;
                if (userAuthCache.size >= MAX_AUTH_CACHE_SIZE) {
                  userAuthCache.clear();
                }
                userAuthCache.set(userId, {
                  role: userRec.role,
                  gudangId: userRec.gudangId,
                  expiresAt: now + AUTH_CACHE_TTL_MS,
                });
              }
            }
          }
        } catch {
          // fallback to token values
        }

        session.user.role = role;
        session.user.gudangId = gudangId;

        if (role === "admin") {
          session.user.permissions = getAllPermissionIds();
          session.user.roleScope = 'global';
          session.user.mergerGudangIds = [];
        } else {
          const cachedRole = roleAuthCache.get(role);
          if (cachedRole && cachedRole.expiresAt > now) {
            session.user.permissions = [...cachedRole.permissions];
            session.user.roleScope = cachedRole.roleScope;
            session.user.mergerGudangIds = [...cachedRole.mergerGudangIds];
          } else {
            try {
              const roleRec = await prisma.roleConfig.findUnique({
                where: { roleId: role },
                select: { permissions: true, scope: true, gudangIds: true },
              });
              const rawPerms: unknown = roleRec ? JSON.parse(roleRec.permissions) : [];
              const permissions: string[] = Array.isArray(rawPerms)
                ? rawPerms.filter((p): p is string => typeof p === 'string')
                : [];
              const roleScope: RoleScope = (roleRec?.scope as RoleScope) ?? 'gudang';
              const rawGudangs: unknown = roleRec?.gudangIds ? JSON.parse(roleRec.gudangIds) : [];
              const mergerGudangIds: number[] = Array.isArray(rawGudangs)
                ? rawGudangs.map(Number).filter((n) => Number.isInteger(n))
                : [];
              session.user.permissions = permissions;
              session.user.roleScope = roleScope;
              session.user.mergerGudangIds = mergerGudangIds;
              if (roleRec) {
                if (roleAuthCache.size >= MAX_AUTH_CACHE_SIZE) {
                  roleAuthCache.clear();
                }
                roleAuthCache.set(role, {
                  permissions: [...permissions],
                  roleScope,
                  mergerGudangIds: [...mergerGudangIds],
                  expiresAt: now + AUTH_CACHE_TTL_MS,
                });
              }
            } catch {
              session.user.permissions = [];
              session.user.roleScope = 'gudang';
              session.user.mergerGudangIds = [];
            }
          }
        }
      }
      return session;
    },
  },
  providers: [
    Credentials({
      async authorize(credentials) {
        if (!credentials?.username || !credentials?.password) return null;

        const user = await prisma.user.findUnique({
          where: { username: credentials.username as string },
        });

        if (!user) return null;

        const valid = await bcrypt.compare(
          credentials.password as string,
          user.password
        );

        if (!valid) return null;

        return {
          id: user.userId,
          name: user.username,
          role: user.role,
          gudangId: user.gudangId,
        };
      },
    }),
  ],
});

export { handlers, signIn, signOut };
export const auth = cache(async () => rawAuth());
