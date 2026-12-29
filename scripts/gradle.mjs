// Runs the Android Gradle wrapper from any shell (cmd, PowerShell, Git Bash, macOS/Linux).
// Usage: node scripts/gradle.mjs assembleDebug
// If JAVA_HOME is not set, Android Studio's bundled JDK is used when it is found.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const android = resolve(import.meta.dirname, '..', 'android')
const windows = process.platform === 'win32'
const env = { ...process.env }

if (!env.JAVA_HOME) {
  const candidates = windows
    ? ['C:\\Program Files\\Android\\Android Studio\\jbr']
    : ['/Applications/Android Studio.app/Contents/jbr/Contents/Home', '/opt/android-studio/jbr']
  const found = candidates.find((p) => existsSync(p))
  if (found) env.JAVA_HOME = found
}

const wrapper = windows ? join(android, 'gradlew.bat') : join(android, 'gradlew')
// The folder name may hold spaces: on Windows the wrapper runs through cmd, so quote it.
const run = spawnSync(windows ? `"${wrapper}"` : wrapper, process.argv.slice(2), { cwd: android, env, stdio: 'inherit', shell: windows })
process.exit(run.status ?? 1)
