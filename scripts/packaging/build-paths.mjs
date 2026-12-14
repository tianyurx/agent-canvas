// Release-only. Never patch signed or compressed files. Remap before linking
// and check the uncompressed executable and resources before distribution.
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {homedir, tmpdir} from 'node:os'
import {basename, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

function prefixes(dir, env) {
  const paths = new Map()
  for (const [path, target] of [
    [homedir(), '/builder'], [tmpdir(), '/build-tmp'], [env.CARGO_HOME, '/cargo'],
    [env.RUSTUP_HOME, '/rustup'], [dir, '/canvas'], [env.CARGO_TARGET_DIR, '/target'],
  ]) {
    if (!path) continue
    const absolute = resolve(path)
    if (absolute === resolve(absolute, '..')) continue
    paths.set(absolute, target)
    try { paths.set(realpathSync(absolute), target) } catch { /* Cargo may create it later. */ }
  }
  // rustc applies the final matching rule. Prefer the most specific prefix.
  return [...paths].sort(([a], [b]) => a.length - b.length)
}

export function buildEnv(dir = process.cwd(), env = process.env) {
  const flags = env.CARGO_ENCODED_RUSTFLAGS !== undefined
    ? env.CARGO_ENCODED_RUSTFLAGS.split('\x1f')
    : (env.RUSTFLAGS ?? '').split(' ')
  for (const [path, to] of prefixes(dir, env)) {
    if (/[=\x1f]/.test(path)) throw Error('Use an unambiguous release path.')
    flags.push('--remap-path-prefix=' + path + '=' + to)
  }
  const result = {...env, CARGO_ENCODED_RUSTFLAGS: flags.filter(Boolean).join('\x1f')}
  delete result.RUSTFLAGS
  return result
}

export function verifyPaths(files, dir = process.cwd(), env = process.env) {
  // Include other build roots when inspecting a package from a different machine.
  const roots = ['/Users/', '/private/var/folders/', '/var/folders/', 'C:\\Users\\', 'C:/Users/', '/home/']
  for (const [path] of prefixes(dir, env)) {
    if (['/tmp', '/private/tmp', '/var/tmp'].includes(path)) continue
    roots.push(path, path.replaceAll('\\', '/'))
  }
  const needles = [...new Set(roots)].flatMap(x => [Buffer.from(x), Buffer.from(x,'utf16le')])
  let checked = 0, upstreamPaths = 0
  function scan(path) {
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      for (const file of readdirSync(path)) scan(join(path, file))
      return
    }
    if (!stat.isFile()) throw Error('Only regular files and directories are supported.')
    const data = readFileSync(path)
    // Tauri's unmodified Linux asset has five paths from its public CI build.
    // Treat only those exact paths in that exact binary as upstream metadata.
    if (basename(path) === 'libgsttauriasset.so' &&
        createHash('sha256').update(data).digest('hex') === '7e94585bd146e20022df4fee574f10967840bae9ded3b5099a13b182cdb0d2f8') {
      const prefix = Buffer.from('/home/runner/.cargo/registry/src/')
      for (let at = data.indexOf(prefix); at >= 0; at = data.indexOf(prefix,at+prefix.length)) {
        data.fill(0,at,at+prefix.length)
        upstreamPaths++
      }
    }
    if (needles.some(pattern => data.includes(pattern))) {
      throw Error('Local build path in release content. Rebuild with remapped Rust paths.')
    }
    checked++
  }
  files.forEach(scan)
  if (!checked) throw Error('No release files to inspect.')
  return upstreamPaths ? {checked,upstreamPaths} : {checked}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , mode, ...args] = process.argv
  if (mode === 'check') {
    try {
      console.log(JSON.stringify(verifyPaths(args)))
    } catch (error) {
      console.error(error.code ? 'Could not read all release files.' : error.message)
      process.exitCode = 1
    }
  } else if (mode === 'build') {
    const run = spawnSync('cargo', ['tauri','build',...args], {stdio:'inherit', env:buildEnv()})
    if (run.error) throw run.error
    process.exitCode = run.status ?? 1
  } else throw Error('Use build with Tauri arguments or check with unpacked files.')
}
