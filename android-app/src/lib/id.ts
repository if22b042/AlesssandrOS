const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A ULID (26 characters, Crockford base32): 10 for the time, 16 random. The PC accepts it as a workout id. */
export function newUlid(nowMs: number = Date.now(), random: () => number = Math.random): string {
  let time = ''
  let t = Math.floor(nowMs)
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD.charAt(t % 32) + time
    t = Math.floor(t / 32)
  }
  let rand = ''
  for (let i = 0; i < 16; i++) rand += CROCKFORD.charAt(Math.floor(random() * 32) % 32)
  return time + rand
}
