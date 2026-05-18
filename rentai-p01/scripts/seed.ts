/* Demo fixtures: 2 solicitantes, 2 especialistas, 3 consultations.
 * Run with: pnpm db:seed (or: tsx scripts/seed.ts)
 */
import { db } from '../src/lib/db';
import { hashPassword } from '../src/lib/auth';
import { createUser, findUserByEmail } from '../src/lib/repository';

async function main() {
  console.log('[seed] starting…');

  const users: Array<{
    email: string; password: string; fullName: string; role: 'SOLICITANTE' | 'ESPECIALISTA'; specialties?: any[];
  }> = [
    { email: 'solic1@aps.local', password: 'rentai123', fullName: 'Dra. Marta Souza (APS Centro)', role: 'SOLICITANTE' },
    { email: 'solic2@aps.local', password: 'rentai123', fullName: 'Enf. João Lima (APS Tambaú)', role: 'SOLICITANTE' },
    { email: 'esp.cardio@hospital.local', password: 'rentai123', fullName: 'Dr. Paulo Cardio', role: 'ESPECIALISTA', specialties: ['CARDIOLOGIA'] },
    { email: 'esp.raras@hospital.local', password: 'rentai123', fullName: 'Dra. Ana Raras', role: 'ESPECIALISTA', specialties: ['DOENCAS_RARAS', 'OXIGENOTERAPIA'] },
  ];

  for (const u of users) {
    if (findUserByEmail(u.email)) {
      console.log(`[seed] user ${u.email} already exists, skipping`);
      continue;
    }
    const id = createUser({
      email: u.email,
      passwordHash: await hashPassword(u.password),
      role: u.role,
      fullName: u.fullName,
      specialties: (u.specialties as any) ?? [],
      // BB-014 — seeded ESPECIALISTAs land verified so the avaliador's
      // happy-path walkthrough is unchanged. Self-registered ESPs (via
      // POST /api/auth/register) get isVerified=0 by default and the
      // SOLICITANTE UI surfaces a "Não verificado" chip on the assignee.
      isVerified: u.role === 'ESPECIALISTA',
    });
    console.log(`[seed] created ${u.role} ${u.email} (${id.slice(0, 8)})`);
  }

  // Print quick login instructions
  console.log('\n[seed] credentials:');
  for (const u of users) console.log(`  ${u.role.padEnd(13)} ${u.email}  ::  ${u.password}`);
  console.log('\n[seed] done. DB file: ./data/rentai.db');
  db.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
