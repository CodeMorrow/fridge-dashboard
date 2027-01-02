import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, readdirSync, existsSync, statSync, rmSync, utimesSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/backup.sh', import.meta.url));

// A fake install (APP_DIR) and an empty backup folder, both in a temp dir.
function setup({ env = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fridge-backup-'));
  const app = join(root, 'app'), out = join(root, 'out');
  mkdirSync(join(app, 'server', 'team-logos'), { recursive: true });
  mkdirSync(out);
  if (env) writeFileSync(join(app, 'server', '.env'), 'SECRET=1\n');
  writeFileSync(join(app, 'server', 'displays.json'), '{}');
  writeFileSync(join(app, 'server', 'team-logos', 'a.png'), 'x');
  const run = (extra = {}) => spawnSync('bash', [script], { env: { ...process.env, APP_DIR: app, BACKUP_DIR: out, ...extra }, encoding: 'utf8' });
  return { root, out, run, list: () => readdirSync(out).sort() };
}

test('backup keeps only the newest KEEP archives and leaves other files alone', () => {
  const t = setup();
  try {
    for (let i = 1; i <= 20; i++) writeFileSync(join(t.out, `fridge-backup-2026010${i % 10}-0000${String(i).padStart(2, '0')}.tar.gz`), 'old');
    writeFileSync(join(t.out, 'notes.txt'), 'mine');
    const r = t.run({ KEEP: '3' });
    assert.equal(r.status, 0, r.stderr);
    const names = t.list();
    const archives = names.filter((n) => n.startsWith('fridge-backup-'));
    assert.equal(archives.length, 3);
    assert.ok(names.includes('notes.txt'));
    assert.ok(!names.some((n) => n.endsWith('.partial')));
    const newest = archives[archives.length - 1]; // today's real archive sorts last
    assert.ok(statSync(join(t.out, newest)).size > 100); // a real archive, not a 3-byte fake
    assert.equal(statSync(join(t.out, newest)).mode & 0o777, 0o600);
    const listing = spawnSync('tar', ['-tzf', join(t.out, newest)], { encoding: 'utf8' }).stdout;
    for (const f of ['server/.env', 'server/displays.json', 'server/team-logos/a.png']) assert.ok(listing.includes(f), f);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('backup refuses bad KEEP or a wrong APP_DIR and deletes nothing', () => {
  const t = setup();
  try {
    writeFileSync(join(t.out, 'fridge-backup-20260101-000001.tar.gz'), 'old');
    for (const keep of ['0', 'abc', '-1']) assert.notEqual(t.run({ KEEP: keep }).status, 0, 'KEEP=' + keep);
    assert.deepEqual(t.list(), ['fridge-backup-20260101-000001.tar.gz']);
    const none = setup({ env: false });
    try { assert.notEqual(none.run().status, 0); assert.deepEqual(none.list(), []); } finally { rmSync(none.root, { recursive: true, force: true }); }
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('KEEP with a leading zero is read as decimal', () => {
  const t = setup();
  try {
    for (let i = 1; i <= 12; i++) writeFileSync(join(t.out, `fridge-backup-20260101-0000${String(i).padStart(2, '0')}.tar.gz`), 'old');
    assert.equal(t.run({ KEEP: '08' }).status, 0);
    assert.equal(t.list().length, 8);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('backup prunes stale .partial files of our own name only', () => {
  const t = setup();
  try {
    const old = new Date(Date.now() - 3 * 86400e3);
    for (const n of ['fridge-backup-20260101-000001.tar.gz.partial', 'other.tar.gz.partial']) {
      writeFileSync(join(t.out, n), 'x'); utimesSync(join(t.out, n), old, old);
    }
    writeFileSync(join(t.out, 'fridge-backup-20260102-000001.tar.gz.partial'), 'fresh');
    assert.equal(t.run().status, 0);
    const names = t.list();
    assert.ok(!names.includes('fridge-backup-20260101-000001.tar.gz.partial'));
    assert.ok(names.includes('other.tar.gz.partial'));
    assert.ok(names.includes('fridge-backup-20260102-000001.tar.gz.partial'));
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('backup refuses a missing BACKUP_DIR unless BACKUP_CREATE_DIR=1', () => {
  const t = setup();
  try {
    const missing = join(t.root, 'not-mounted', 'fridge');
    const r = t.run({ BACKUP_DIR: missing });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /does not exist/);
    assert.equal(existsSync(join(t.root, 'not-mounted')), false);
    assert.equal(t.run({ BACKUP_DIR: missing, BACKUP_CREATE_DIR: '1' }).status, 0);
    assert.equal(readdirSync(missing).length, 1);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('a failed prune still writes the new archive but exits nonzero', () => {
  const t = setup();
  try {
    for (const d of ['20200101-000000', '20200102-000000']) writeFileSync(join(t.out, `fridge-backup-${d}.tar.gz`), 'x');
    // A stub rm that refuses archives, first on PATH.
    const bin = join(t.root, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'rm'), '#!/bin/sh\nfor a; do case "$a" in *.tar.gz) exit 1;; esac; done\nexec /bin/rm "$@"\n');
    chmodSync(join(bin, 'rm'), 0o755);
    const r = t.run({ KEEP: '1', PATH: `${bin}:${process.env.PATH}` });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /could not prune/);
    assert.equal(t.list().length, 3, 'nothing deleted, new archive written');
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

// The restore drill: what backup.sh writes, restore.sh puts back into a fresh install with the installer's modes.
const restoreScript = fileURLToPath(new URL('../../deploy/restore.sh', import.meta.url));
const owner = spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim();
const restore = (app, archive) => spawnSync('bash', [restoreScript, archive], { env: { ...process.env, APP_DIR: app, OWNER: owner }, encoding: 'utf8', timeout: 20000 }); // a hang fails, not stalls

test('restore: a backup comes back whole, with .env 600, data 700 and logos 644', () => {
  const t = setup();
  try {
    mkdirSync(join(t.root, 'app', 'server', 'data'));
    writeFileSync(join(t.root, 'app', 'server', 'data', 'dinners.json'), '{"2026-12-11":"Tacos"}');
    assert.equal(t.run().status, 0);
    const fresh = join(t.root, 'fresh'); mkdirSync(join(fresh, 'server'), { recursive: true });
    const r = restore(fresh, join(t.out, t.list()[0]));
    assert.equal(r.status, 0, r.stderr);
    const f = (p) => join(fresh, 'server', p);
    assert.equal(readFileSync(f('.env'), 'utf8'), 'SECRET=1\n');
    assert.equal(readFileSync(f('data/dinners.json'), 'utf8'), '{"2026-12-11":"Tacos"}');
    assert.equal(readFileSync(f('team-logos/a.png'), 'utf8'), 'x');
    assert.equal(statSync(f('.env')).mode & 0o777, 0o600);
    assert.equal(statSync(f('data')).mode & 0o777, 0o700);
    assert.equal(statSync(f('team-logos/a.png')).mode & 0o777, 0o644);
    assert.equal(statSync(f('displays.json')).mode & 0o777, 0o644);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('restore: an archive with anything but backed-up files is refused before writing', () => {
  const t = setup();
  try {
    const src = join(t.root, 'src'); mkdirSync(join(src, 'server'), { recursive: true });
    writeFileSync(join(src, 'server', '.env'), 'X=1\n'); writeFileSync(join(src, 'server', 'index.js'), 'evil');
    const bad = join(t.root, 'bad.tar.gz');
    spawnSync('tar', ['-czf', bad, '-C', src, 'server/.env', 'server/index.js']);
    const fresh = join(t.root, 'fresh'); mkdirSync(join(fresh, 'server'), { recursive: true });
    const r = restore(fresh, bad);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /unexpected paths/);
    assert.equal(existsSync(join(fresh, 'server', '.env')), false);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('restore: links are refused, and a logo name with a space is fine', () => {
  const t = setup();
  try {
    writeFileSync(join(t.root, 'app', 'server', 'team-logos', 'Green Bay.png'), 'gb');
    assert.equal(t.run().status, 0);
    const fresh = join(t.root, 'fresh'); mkdirSync(join(fresh, 'server'), { recursive: true });
    assert.equal(restore(fresh, join(t.out, t.list()[0])).status, 0);
    assert.equal(readFileSync(join(fresh, 'server', 'team-logos', 'Green Bay.png'), 'utf8'), 'gb');
    const src = join(t.root, 'src'); mkdirSync(join(src, 'server'), { recursive: true });
    symlinkSync('/etc/hosts', join(src, 'server', '.env'));
    const bad = join(t.root, 'link.tar.gz');
    spawnSync('tar', ['-czf', bad, '-C', src, 'server/.env']);
    const fresh2 = join(t.root, 'fresh2'); mkdirSync(join(fresh2, 'server'), { recursive: true });
    const r = restore(fresh2, bad);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /links or special files/);
    assert.equal(existsSync(join(fresh2, 'server', '.env')), false);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('a good run stamps server/data/last-backup for the frame; a refused run does not', () => {
  const t = setup();
  const stamp = join(t.root, 'app', 'server', 'data', 'last-backup');
  try {
    mkdirSync(join(t.root, 'app', 'server', 'data'));
    assert.notEqual(t.run({ KEEP: '0' }).status, 0);
    assert.ok(!existsSync(stamp));
    const r = t.run();
    assert.equal(r.status, 0, r.stderr);
    assert.ok(Date.now() - statSync(stamp).mtimeMs < 60e3);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('backup and restore never follow a link planted in server/data', () => {
  const t = setup();
  try {
    const outside = join(t.root, 'outside'); writeFileSync(outside, 'keep');
    const old = new Date(Date.now() - 86400e3); utimesSync(outside, old, old); chmodSync(outside, 0o644);
    const data = join(t.root, 'app', 'server', 'data'); mkdirSync(data);
    writeFileSync(join(data, 'dinners.json'), '{}'); writeFileSync(join(data, 'f.json'), '{}');
    const unchanged = () => { const s = statSync(outside); assert.equal(readFileSync(outside, 'utf8'), 'keep'); assert.equal(s.mtimeMs, old.getTime()); assert.equal(s.mode & 0o777, 0o644); };
    assert.equal(t.run().status, 0);
    const arc = join(t.root, 'good.tar.gz'); copyFileSync(join(t.out, t.list()[0]), arc);
    rmSync(join(data, 'last-backup')); symlinkSync(outside, join(data, 'last-backup')); // planted before the stamp
    const refused = t.run(); // restore.sh would refuse an archive that holds it
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /cannot be restored.*server\/data\/last-backup/s);
    assert.equal(t.list().length, 1); // no archive, no .partial
    unchanged();
    rmSync(join(data, 'last-backup'));
    symlinkSync(outside, join(data, 'dinners.json.bak')); // links planted after the backup
    rmSync(join(data, 'dinners.json')); symlinkSync(outside, join(data, 'dinners.json'));
    writeFileSync(join(data, 'since.json'), 'new'); // a real file added after the backup stays
    rmSync(join(data, 'f.json')); assert.equal(spawnSync('mkfifo', [join(data, 'f.json')]).status, 0); // copying the backup's file onto a FIFO would hang
    const r = restore(join(t.root, 'app'), arc);
    assert.equal(r.status, 0, r.stderr);
    unchanged();
    assert.equal(readFileSync(join(data, 'dinners.json'), 'utf8'), '{}');
    assert.equal(statSync(join(data, 'dinners.json')).mode & 0o777, 0o600);
    assert.equal(readFileSync(join(data, 'since.json'), 'utf8'), 'new');
    assert.ok(lstatSync(join(data, 'f.json')).isFile());
    assert.ok(!existsSync(join(data, 'dinners.json.bak')) && !lstatSync(data).isSymbolicLink());
    assert.deepEqual(readdirSync(join(t.root, 'app', 'server')).filter((n) => n.startsWith('.restore')), []); // the temp folder is gone
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('restore: a failed swap puts the old data back instead of deleting it', () => {
  const t = setup();
  try {
    const data = join(t.root, 'app', 'server', 'data'); mkdirSync(data);
    writeFileSync(join(data, 'dinners.json'), '{"2026-12-11":"Tacos"}');
    assert.equal(t.run().status, 0);
    writeFileSync(join(data, 'dinners.json'), '{"2026-12-12":"Soup"}'); // the live copy, newer than the backup
    const bin = join(t.root, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'mv'), `#!/bin/sh\n[ "$1" = merged ] && exit 1\nexec ${spawnSync('which', ['mv'], { encoding: 'utf8' }).stdout.trim()} "$@"\n`); // the second rename fails
    chmodSync(join(bin, 'mv'), 0o755);
    const r = spawnSync('bash', [restoreScript, join(t.out, t.list()[0])], { env: { ...process.env, APP_DIR: join(t.root, 'app'), OWNER: owner, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /as it was before the restore, but whatever the archive held of \.env, displays\.json and team-logos is already in place/);
    assert.equal(readFileSync(join(data, 'dinners.json'), 'utf8'), '{"2026-12-12":"Soup"}');
    assert.deepEqual(readdirSync(join(t.root, 'app', 'server')).filter((n) => n.startsWith('.restore') || n.startsWith('data.before-restore')), []);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('restore: the data from before is kept beside the restored copy, so restoring an older archive loses no dinners', () => {
  const t = setup();
  try {
    const data = join(t.root, 'app', 'server', 'data'); mkdirSync(data);
    writeFileSync(join(data, 'dinners.json'), '{"2026-12-11":"Tacos"}');
    assert.equal(t.run().status, 0);
    writeFileSync(join(data, 'dinners.json'), '{"2026-12-11":"Tacos","2026-12-12":"Soup"}'); // entered after the backup
    chmodSync(data, 0o700); // as install-linux.sh makes it
    const r = restore(join(t.root, 'app'), join(t.out, t.list()[0]));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(data, 'dinners.json'), 'utf8'), '{"2026-12-11":"Tacos"}'); // the archive's copy
    const kept = readdirSync(join(t.root, 'app', 'server')).filter((n) => n.startsWith('data.before-restore-'));
    assert.equal(kept.length, 1);
    assert.equal(readFileSync(join(t.root, 'app', 'server', kept[0], 'dinners.json'), 'utf8'), '{"2026-12-11":"Tacos","2026-12-12":"Soup"}');
    assert.match(r.stdout, /kept in .*data\.before-restore-/);
    assert.equal(statSync(join(t.root, 'app', 'server', kept[0])).mode & 0o777, 0o700); // moved as it was: still the service's private folder
    assert.deepEqual(readdirSync(join(t.root, 'app', 'server')).filter((n) => n.startsWith('.restore')), []);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('restore: refuses the folder the running service uses, wherever it is, and still allows a drill elsewhere', () => {
  const t = setup();
  try {
    assert.equal(t.run().status, 0);
    const app = join(t.root, 'app'), drill = join(t.root, 'drill'), bin = join(t.root, 'bin');
    mkdirSync(join(drill, 'server'), { recursive: true }); mkdirSync(bin);
    // active unless STOPPED; answers only the exact question asked of this unit
    writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\ncase "$*" in\n  "is-active --quiet fridge-dashboard") [ -z "$STOPPED" ] ;;\n  "show -p WorkingDirectory --value fridge-dashboard") echo "\${WD-${app}}" ;;\n  *) exit 1 ;;\nesac\n`);
    chmodSync(join(bin, 'systemctl'), 0o755);
    const run = (dir, env) => spawnSync('bash', [restoreScript, join(t.out, t.list()[0])], { env: { ...process.env, APP_DIR: dir, OWNER: owner, PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8', timeout: 20000 });
    const r = run(app);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /stop the service first/);
    assert.equal(run(drill).status, 0);
    assert.notEqual(run(drill, { WD: '' }).status, 0); // the folder can't be read: refuse
    assert.equal(run(app, { STOPPED: '1' }).status, 0); // the documented way: stop, then restore
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('backup fails on a hard link, which restore also refuses', () => {
  const t = setup();
  try {
    const data = join(t.root, 'app', 'server', 'data'); mkdirSync(data);
    writeFileSync(join(data, 'a.json'), '{}'); linkSync(join(data, 'a.json'), join(data, 'b.json'));
    assert.match(t.run().stderr, /cannot be restored/);
    assert.deepEqual(t.list(), []);
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});

test('backup fails on a FIFO in server/data and prunes nothing', () => {
  const t = setup();
  try {
    const data = join(t.root, 'app', 'server', 'data'); mkdirSync(data);
    assert.equal(spawnSync('mkfifo', [join(data, 'pipe')]).status, 0);
    writeFileSync(join(t.out, 'fridge-backup-20260101-000001.tar.gz'), 'old');
    const r = t.run({ KEEP: '1' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /cannot be restored/);
    assert.deepEqual(t.list(), ['fridge-backup-20260101-000001.tar.gz']);
    assert.ok(!existsSync(join(data, 'last-backup')));
  } finally { rmSync(t.root, { recursive: true, force: true }); }
});
