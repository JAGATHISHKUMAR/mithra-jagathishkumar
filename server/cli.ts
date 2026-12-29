/**
 * Server-side admin commands, run on the computer (or in the container) that holds the MITHRA database.
 *
 *   npm run operator -- --name "Asha Rao" --username asha [--email asha@example.com] [--phone 98xxxxxxxx]
 *
 * Adds a MITHRA operator (Super Admin). The password is typed in (hidden) or, when nothing is typed at a terminal,
 * read from MITHRA_OPERATOR_PASSWORD. With --email or --phone the password may be left empty: the operator then
 * signs in with Google or an SMS code. In Docker: docker exec -it mithra npm run operator -- --name ... --username ...
 */
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline'
import { createOperator, Name, Password, Username } from './platform/auth.ts'
import { PlatformError } from './platform/registry.ts'

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    // Echo nothing while the password is typed.
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })
    write._writeToOutput = (s: string) => {
      if (s.startsWith(question)) process.stdout.write(question)
    }
    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

async function addOperator(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { name: { type: 'string' }, username: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' } } })
  const name = Name.safeParse(values.name ?? '')
  const username = Username.safeParse(values.username ?? '')
  if (!name.success || !username.success) {
    console.error('Usage: npm run operator -- --name "Full name" --username login.name [--email name@gmail.com] [--phone 98xxxxxxxx]')
    if (!username.success && values.username) console.error(username.error.issues[0].message)
    process.exit(2)
  }
  let password = process.env.MITHRA_OPERATOR_PASSWORD ?? ''
  if (!password && process.stdin.isTTY) {
    const hint = values.email || values.phone ? ' (leave empty to sign in only with Google or SMS)' : ''
    password = await askHidden(`Password for ${username.data}${hint}: `)
    if (password && (await askHidden('Type it again: ')) !== password) {
      console.error('The passwords do not match. Nothing was changed.')
      process.exit(1)
    }
  }
  if (password && !Password.safeParse(password).success) {
    console.error('Use at least 8 characters for the password. Nothing was changed.')
    process.exit(1)
  }
  const u = createOperator({ name: name.data, username: username.data, password: password || null, email: values.email ?? null, phone: values.phone ?? null })
  const ways = [password && `username ${u.username} and password`, u.email && `Google (${u.email})`, u.phone && `an SMS code to ${u.phone}`].filter(Boolean)
  console.log(`Added operator ${u.display_name}. They sign in with ${ways.join(', or ')}.`)
}

const [command, ...rest] = process.argv.slice(2)
try {
  if (command === 'add-operator') await addOperator(rest)
  else {
    console.error('Commands: add-operator   (npm run operator -- --name "Full name" --username login.name)')
    process.exit(2)
  }
} catch (e) {
  if (e instanceof PlatformError) {
    console.error(e.message, ...(e.issues ?? []).filter((i) => i.message !== e.message).map((i) => `\n  ${i.path}: ${i.message}`))
    process.exit(1)
  }
  throw e
}
