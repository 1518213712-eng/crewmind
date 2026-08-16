// Where uploaded skill packs land on disk. Mirrors backup/paths.ts's
// backupDir(): a sibling directory next to workspacesDir, overridable via its
// own env var, resolved once per call (cheap, no caching needed).

import path from 'node:path'

/**
 * `<workspacesDir>/../skills` by default. Each uploaded skill zip is unpacked
 * into its own `<skillsDir>/<nanoid>/` subdirectory (see skills/upload.ts),
 * which is what the resulting SkillPack.path points at.
 *
 * Overridable via CREWMIND_UPLOADED_SKILLS_DIR (resolved against the
 * server's cwd), same convention as CREWMIND_BACKUP_DIR in backup/paths.ts.
 * Deliberately a DIFFERENT directory from the built-in-skill roots
 * (CREWMIND_BUILTIN_SKILLS_DIR / skills/builtin — see store.ts): uploaded
 * packs are content this server itself owns and must be included in a
 * migration bundle / backup, whereas built-in roots are pointers at content
 * the deployment installed itself and are never vendored here.
 */
export function skillsDir(workspacesDir: string): string {
  const raw = process.env.CREWMIND_UPLOADED_SKILLS_DIR
  if (raw && raw.trim()) return path.resolve(process.cwd(), raw.trim())
  return path.resolve(workspacesDir, '..', 'skills')
}
