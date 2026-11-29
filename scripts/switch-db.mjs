import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const target = process.argv[2]; // 'sqlite' or 'postgres'
const schemaPath = path.join(process.cwd(), 'prisma', 'schema.prisma');

if (!fs.existsSync(schemaPath)) {
  console.error('Error: prisma/schema.prisma not found');
  process.exit(1);
}

let schema = fs.readFileSync(schemaPath, 'utf8');

if (target === 'sqlite') {
  schema = schema.replace(/provider\s*=\s*"postgresql"/, 'provider  = "sqlite"');
  schema = schema.replace(/(\n\s*)directUrl\s*=\s*env\("DIRECT_URL"\)/, '$1// directUrl = env("DIRECT_URL")');
  fs.writeFileSync(schemaPath, schema);
  console.log('✅ schema.prisma berhasil diset ke SQLite');
  try {
    execSync('npx prisma generate', { stdio: 'inherit' });
    console.log('✅ Prisma client berhasil digenerate untuk SQLite');
  } catch (err) {
    console.error('Gagal generate prisma client:', err.message);
  }
} else if (target === 'postgres' || target === 'postgresql') {
  schema = schema.replace(/provider\s*=\s*"sqlite"/, 'provider  = "postgresql"');
  schema = schema.replace(/(\n\s*)\/\/\s*directUrl\s*=\s*env\("DIRECT_URL"\)/, '$1directUrl = env("DIRECT_URL")');
  fs.writeFileSync(schemaPath, schema);
  console.log('✅ schema.prisma berhasil diset ke PostgreSQL (Supabase)');
  try {
    execSync('npx prisma generate', { stdio: 'inherit' });
    console.log('✅ Prisma client berhasil digenerate untuk PostgreSQL');
  } catch (err) {
    console.error('Gagal generate prisma client:', err.message);
  }
} else {
  console.log('Penggunaan: node scripts/switch-db.mjs [sqlite|postgres]');
}
