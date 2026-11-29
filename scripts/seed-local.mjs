import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const GUDANG_LIST = Array.from({ length: 14 }, (_, i) => ({
  gudangId: i + 1,
  name: `Gudang ${i + 1}`,
  prefix: '5' + String.fromCharCode(64 + (i + 1)),
}));

const APP_MODULES = [
  'dashboard',
  'pipa-nc',
  'repair-packing',
  'audit-sloc',
  'upload',
  'admin-users',
  'admin-roles',
  'settings',
];

const DEFAULT_ROLES = [
  {
    roleId: 'admin',
    name: 'Administrator',
    description: 'Akses penuh ke seluruh sistem tanpa batasan gudang',
    color: 'bg-rose-500',
    isSystem: true,
    scope: 'global',
    permissions: JSON.stringify(APP_MODULES),
  },
  {
    roleId: 'user',
    name: 'Operator Gudang',
    description: 'Akses terikat ke 1 gudang PIC (Gudang 1–14)',
    color: 'bg-sky-500',
    isSystem: true,
    scope: 'gudang',
    permissions: JSON.stringify(['dashboard', 'pipa-nc', 'repair-packing', 'audit-sloc', 'upload']),
  },
];

async function main() {
  console.log('🌱 Memulai proses seeding database lokal SQLite...');

  // 1. Seed Gudang
  console.log('📦 Seeding 14 Gudang...');
  for (const g of GUDANG_LIST) {
    await prisma.gudang.upsert({
      where: { gudangId: g.gudangId },
      update: { name: g.name, prefix: g.prefix },
      create: { gudangId: g.gudangId, name: g.name, prefix: g.prefix, active: true },
    });
  }

  // 2. Seed Roles
  console.log('🛡️  Seeding Roles (admin & user)...');
  for (const r of DEFAULT_ROLES) {
    await prisma.roleConfig.upsert({
      where: { roleId: r.roleId },
      update: {
        name: r.name,
        description: r.description,
        color: r.color,
        isSystem: r.isSystem,
        scope: r.scope,
        permissions: r.permissions,
      },
      create: r,
    });
  }

  // 3. Seed Users
  console.log('👤 Seeding Users...');
  const passwordHash = await bcrypt.hash('spindo123', 10);

  // Admin user
  await prisma.user.upsert({
    where: { username: 'admin' },
    update: { role: 'admin' },
    create: {
      username: 'admin',
      password: passwordHash,
      role: 'admin',
    },
  });

  // Gudang 1 - 14 users
  for (let i = 1; i <= 14; i++) {
    const username = `gudang${i}`;
    await prisma.user.upsert({
      where: { username },
      update: { role: 'user', gudangId: i },
      create: {
        username,
        password: passwordHash,
        role: 'user',
        gudangId: i,
      },
    });
  }

  console.log('✅ Seeding selesai! Akun default yang dibuat:');
  console.log('   - Admin: username "admin", password "spindo123"');
  console.log('   - Operator: username "gudang1" s/d "gudang14", password "spindo123"');
}

main()
  .catch((e) => {
    console.error('❌ Gagal seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
