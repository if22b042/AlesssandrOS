// Writes synthetic demo data (no personal data) into the folder given as argument, for screenshots and trying the app.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ulid } from 'ulid'
const root = process.argv[2]
const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date())
const off = new Date().toLocaleString('en', { timeZone: 'Europe/Vienna', timeZoneName: 'longOffset' }).match(/GMT([+-]\d\d:\d\d)/)?.[1] ?? '+01:00'
const now = `${d}T08:00:00${off}`
const base = (type) => `id: ${ulid()}\ntype: ${type}\ncreated: "${now}"\nupdated: "${now}"\ndevice: demo\n`
const w = (dir, name, fm) => { mkdirSync(join(root, dir), { recursive: true }); writeFileSync(join(root, dir, name), `---\n${fm}---\n`) }
const g1 = ulid()
w('goals', 'half-marathon.md', `id: ${g1}\ntype: goal\ncreated: "${now}"\nupdated: "${now}"\ndevice: demo\ntitle: Half marathon under 1:45\ncolour: goal-4\ngoalType: athletic\nstartDate: "${d}"\n`)
const g2 = ulid()
w('goals', 'analysis.md', `id: ${g2}
type: goal
created: "${now}"
updated: "${now}"
device: demo
` + `title: Pass Analysis 2\ncolour: goal-6\ngoalType: study\nstartDate: "${d}"\n`)
const blocks = [['Run 8 km easy','07:00','07:50','training',g1],['Lecture: Analysis 2','09:00','10:30','lecture',''],['Study Analysis 2','11:00','13:00','study',g2],['Lunch','13:00','13:45','other',''],['TrackLab: best efforts view','15:00','17:30','project',''],['Gym: push day','18:30','19:45','training',g1]]
blocks.forEach(([t,s,e,k,goal],i)=> w('calendar/blocks', `b${i}.md`, base('block') + `title: "${t}"\nstart: "${d}T${s}:00${off}"\nend: "${d}T${e}:00${off}"\nkind: ${k}\noutdoor: ${k==='training' && t.startsWith('Run')}\nsource: manual\nstatus: planned\n${goal?`goal: ${goal}\n`:''}`))
w('calendar/recurring', 'plants.md', base('recurring-task') + `title: Water the plants\ninterval:\n  unit: days\n  n: 3\nlastReset: "${d}T07:00:00${off}"\n`)
w('calendar/recurring', 'sheets.md', base('recurring-task') + `title: Change the bed sheets\ninterval:\n  unit: weeks\n  n: 2\nlastReset: "2026-11-10T09:00:00${off}"\n`)
console.log('seeded', d, off)
