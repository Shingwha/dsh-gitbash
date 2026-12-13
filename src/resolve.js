import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Whether a candidate can be spawned. lstat opens the entry itself instead of
 * following reparse points, so a Store execution alias is seen where stat hits
 * the target's ACL (mirrors the pwsh-local resolution contract).
 */
export function candidateExists(candidate) {
  try {
    const stat = lstatSync(candidate)
    return stat.isFile() || stat.isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Candidate Git Bash `bash.exe` paths, best-known first: well-known install
 * locations, then PATH-derived entries. PATH entries named `WindowsApps` are
 * skipped so the WSL execution alias never wins.
 */
export function candidateGitBashPaths(env = process.env, exists = candidateExists) {
  const programFiles = env.ProgramFiles ?? 'C:\\Program Files'
  const programFilesX86 = env['ProgramFiles(x86)']
  const localAppData = env.LOCALAPPDATA
  const candidates = [join(programFiles, 'Git', 'bin', 'bash.exe')]
  if (programFilesX86 !== undefined) candidates.push(join(programFilesX86, 'Git', 'bin', 'bash.exe'))
  if (localAppData !== undefined) candidates.push(join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe'))
  for (const entry of (env.PATH ?? '').split(';')) {
    const trimmed = entry.trim().replace(/^"|"$/g, '')
    if (trimmed.length === 0) continue
    // A git.exe on PATH (typically <install>\cmd\git.exe) locates the install root.
    if (exists(join(trimmed, 'git.exe'))) candidates.push(join(dirname(trimmed), 'bin', 'bash.exe'))
    // A direct bash.exe on PATH, skipping the WSL WindowsApps execution alias.
    if (!/windowsapps/i.test(trimmed)) candidates.push(join(trimmed, 'bash.exe'))
  }
  return candidates
}

/**
 * Resolve the Git Bash executable this executor spawns.
 * @param configured - an explicit `bashPath` config value, trusted as-is.
 * @returns the first existing candidate on Windows, else `bash` for PATH resolution.
 * @throws when Windows auto-detection finds no Git Bash install.
 */
export function resolveGitBashPath(configured, env = process.env, platform = process.platform, exists = candidateExists) {
  if (configured !== undefined && configured.length > 0) return configured
  if (platform === 'win32') {
    const seen = new Set()
    for (const candidate of candidateGitBashPaths(env, exists)) {
      const key = candidate.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      if (exists(candidate)) return candidate
    }
    throw new Error('gitbash: no Git Bash (bash.exe) found; install Git for Windows or set bashPath in the dsh-gitbash configuration')
  }
  return 'bash'
}
