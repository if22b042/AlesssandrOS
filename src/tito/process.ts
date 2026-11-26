import { attachTitoHost, type HostPort } from './host'
import { createPowerShellProbe } from './probe'

const port = (process as { parentPort?: HostPort }).parentPort

if (port) {
  const host = attachTitoHost({ port, createProbe: () => createPowerShellProbe(), exit: (code) => process.exit(code) })
  process.on('exit', host.shutdown)
  process.on('disconnect', () => {
    host.shutdown()
    process.exit(0)
  })
}
