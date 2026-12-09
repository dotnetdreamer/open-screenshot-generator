/**
 * A memory guard for test runs on macOS, run as Playwright's global setup so
 * every `playwright test` gets it.
 *
 * On a 16 GB Mac, Playwright's WebKit GPU process grew to between 5 and 31 GB
 * within minutes four times (2026-11-16, 11-18, 11-19 and 12-04). macOS ran
 * out of memory, WindowServer stopped, and the user's login session ended,
 * closing every app they had open. That growth barely shows in the process's
 * RSS (the kernel holds its graphics memory), so a guard on RSS alone never
 * fired. This one watches the whole Mac:
 *
 *   free      the free memory percentage macOS reports (kern.memorystatus_level,
 *             the number `memory_pressure` prints)
 *   wired     memory the kernel has locked, which is where the GPU growth lands
 *   swap      swap in use
 *   process   the RSS of each test browser process
 *   compressor how much of its page limit the memory compressor holds
 *             (vm.compressor.pages_compressed against pages_compressed_limit).
 *             Near the limit macOS kills its own services for compressor space
 *             and launchd starts them again, over and over, while the free
 *             percentage still looks fine: on 2026-12-05 the compressor held 98%
 *             of its limit, one jetsam report listed 1,181 processes killed for
 *             compressor space, the load average stayed over 300, and free
 *             memory read 51% throughout. It was still there 10 minutes after
 *             the last test run ended.
 *
 * Before the run it waits while memory is low or another run's test browsers
 * are open, since this Mac can't hold two. During the run it checks every
 * second; past a limit it kills this run's browsers and workers and ends the
 * run, saying which limit and naming the biggest processes.
 *
 * Off on other systems and with E2E_MEMORY_GUARD=off. Limits come from:
 *   E2E_GUARD_MIN_FREE    stop under this many percent free (default 20)
 *   E2E_GUARD_START_FREE  wait to start until this many percent are free (30)
 *   E2E_GUARD_WIRED_GB    stop when wired memory grows by this much (3)
 *   E2E_GUARD_SWAP_GB     stop when swap in use grows by this much (2)
 *   E2E_GUARD_PROCESS_GB  stop when one test browser process passes this RSS (3;
 *                         the editor's WebKit page process reached 2.1 GB in a
 *                         normal Growth run on 2026-12-05)
 *   E2E_GUARD_START_COMPRESSOR  wait to start while the compressor holds more
 *                         than this percent of its limit (85)
 *   E2E_GUARD_MAX_COMPRESSOR    stop past this percent (95)
 *   E2E_GUARD_WAIT_S      the longest wait before the run (300)
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const GB = 1024 ** 3;

const numberFrom = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] !== '' && process.env[name] !== undefined ? value : fallback;
};

const LIMITS = {
  minFree: numberFrom('E2E_GUARD_MIN_FREE', 20),
  startFree: numberFrom('E2E_GUARD_START_FREE', 30),
  wired: numberFrom('E2E_GUARD_WIRED_GB', 3) * GB,
  swap: numberFrom('E2E_GUARD_SWAP_GB', 2) * GB,
  process: numberFrom('E2E_GUARD_PROCESS_GB', 3) * GB,
  startCompressor: numberFrom('E2E_GUARD_START_COMPRESSOR', 85),
  maxCompressor: numberFrom('E2E_GUARD_MAX_COMPRESSOR', 95),
  waitMs: numberFrom('E2E_GUARD_WAIT_S', 300) * 1000,
};

/** A browser Playwright installed, or one of WebKit's helper processes, which launchd starts. */
const TEST_BROWSER = /ms-playwright|com\.apple\.WebKit\.[A-Za-z]+\.Development/;

interface Proc {
  pid: number;
  ppid: number;
  rss: number;
  /** Seconds since it started. */
  age: number;
  command: string;
}

interface Reading {
  free: number;
  wired: number;
  swap: number;
  /** Percent of the compressor's page limit in use, or null where macOS doesn't say. */
  compressor: number | null;
  procs: Proc[];
}

/** "[[dd-]hh:]mm:ss" in seconds. */
function seconds(elapsed: string): number {
  const [days, clock] = elapsed.includes('-') ? elapsed.split('-') : ['0', elapsed];
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0) + Number(days) * 86_400;
}

/** The compressor's pages against its limit, in percent; null when the names are unknown. */
async function compressorShare(): Promise<number | null> {
  try {
    const { stdout } = await run('sysctl', ['-n', 'vm.compressor.pages_compressed', 'vm.compressor.pages_compressed_limit']);
    const [pages, limit] = stdout.trim().split('\n').map(Number);
    return limit > 0 && Number.isFinite(pages) ? Math.round((pages / limit) * 1000) / 10 : null;
  } catch {
    return null;
  }
}

async function read(): Promise<Reading> {
  const [level, vm, swap, ps, compressor] = await Promise.all([
    run('sysctl', ['-n', 'kern.memorystatus_level']),
    run('vm_stat'),
    run('sysctl', ['-n', 'vm.swapusage']),
    run('ps', ['-Ao', 'pid=,ppid=,rss=,etime=,comm='], { maxBuffer: 16 * 1024 * 1024 }),
    compressorShare(),
  ]);
  const pageSize = Number(/page size of (\d+) bytes/.exec(vm.stdout)?.[1] ?? 16_384);
  const wiredPages = Number(/Pages wired down:\s+(\d+)/.exec(vm.stdout)?.[1] ?? 0);
  const used = /used = ([\d.]+)([KMG])/.exec(swap.stdout);
  const swapBytes = used ? Number(used[1]) * { K: 1024, M: 1024 ** 2, G: GB }[used[2] as 'K' | 'M' | 'G'] : 0;
  const procs: Proc[] = [];
  for (const line of ps.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (match) procs.push({ pid: Number(match[1]), ppid: Number(match[2]), rss: Number(match[3]) * 1024, age: seconds(match[4]), command: match[5] });
  }
  return { free: Number(level.stdout.trim()), wired: wiredPages * pageSize, swap: swapBytes, compressor, procs };
}

/**
 * This run's processes: everything under the Playwright process, and WebKit's
 * helpers, which launchd starts, when they started after this run did.
 */
function ownProcesses(procs: Proc[], runAge: number): Proc[] {
  const children = new Map<number, Proc[]>();
  for (const proc of procs) children.set(proc.ppid, [...(children.get(proc.ppid) ?? []), proc]);
  const own: Proc[] = [];
  const walk = (pid: number) => {
    for (const child of children.get(pid) ?? []) {
      own.push(child);
      walk(child.pid);
    }
  };
  walk(process.pid);
  const ids = new Set(own.map((proc) => proc.pid));
  for (const proc of procs) {
    if (proc.ppid === 1 && !ids.has(proc.pid) && TEST_BROWSER.test(proc.command) && proc.age <= runAge) own.push(proc);
  }
  return own;
}

const gigabytes = (bytes: number) => (Math.abs(bytes) < GB ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / GB).toFixed(1)} GB`);
const nameOf = (command: string) => command.split('/').pop() ?? command;
const biggest = (procs: Proc[]) =>
  [...procs]
    .sort((a, b) => b.rss - a.rss)
    .slice(0, 5)
    .map((proc) => `${nameOf(proc.command)} (pid ${proc.pid}) ${gigabytes(proc.rss)}`)
    .join(', ');

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default async function memoryGuard() {
  if (process.platform !== 'darwin' || process.env.E2E_MEMORY_GUARD === 'off') return undefined;

  // Before the run: wait for enough free memory and for another run's test browsers to close.
  const waitUntil = Date.now() + LIMITS.waitMs;
  let said = '';
  for (;;) {
    const reading = await read();
    const others = reading.procs.filter((proc) => TEST_BROWSER.test(proc.command));
    const reason =
      reading.free < LIMITS.startFree
        ? `only ${reading.free}% of memory is free and the run needs ${LIMITS.startFree}%`
        : reading.compressor !== null && reading.compressor > LIMITS.startCompressor
          ? `the memory compressor holds ${reading.compressor}% of its limit and the run needs it under ${LIMITS.startCompressor}% ` +
            `(near the limit macOS kills its own services; a restart clears it)`
          : others.length > 0
          ? `another test run's browsers are open (${others
              .slice(0, 4)
              .map((proc) => `${nameOf(proc.command)} pid ${proc.pid}`)
              .join(', ')}), and this Mac can't hold two`
          : '';
    if (!reason) break;
    if (Date.now() >= waitUntil) {
      throw new Error(`[memory guard] Not starting: ${reason}. Biggest processes: ${biggest(reading.procs)}.`);
    }
    if (reason !== said) {
      console.error(`[memory guard] Waiting up to ${Math.round((waitUntil - Date.now()) / 1000)} s: ${reason}.`);
      said = reason;
    }
    await pause(5_000);
  }

  const start = await read();
  const startedAt = Date.now();
  const peak = { lowestFree: start.free, wired: 0, swap: 0, process: 0, compressor: start.compressor };
  let busy = false;
  let stopped = false;

  const stop = (reason: string, reading: Reading, own: Proc[]) => {
    stopped = true;
    // Browsers first, then the workers that started them.
    const victims = [...own].sort((a, b) => Number(TEST_BROWSER.test(b.command)) - Number(TEST_BROWSER.test(a.command)));
    for (const proc of victims) {
      try {
        process.kill(proc.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
    console.error(
      `\n[memory guard] Stopped this test run to keep the Mac from running out of memory: ${reason}. ` +
        `Killed ${victims.length} of its processes. Biggest processes on the Mac: ${biggest(reading.procs)}.\n`
    );
    process.exit(99);
  };

  const timer = setInterval(async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const reading = await read();
      const own = ownProcesses(reading.procs, (Date.now() - startedAt) / 1000 + 2);
      const browsers = own.filter((proc) => TEST_BROWSER.test(proc.command));
      const largest = browsers.reduce<Proc | null>((top, proc) => (!top || proc.rss > top.rss ? proc : top), null);
      const wired = reading.wired - start.wired;
      const swap = reading.swap - start.swap;
      peak.lowestFree = Math.min(peak.lowestFree, reading.free);
      peak.wired = Math.max(peak.wired, wired);
      peak.swap = Math.max(peak.swap, swap);
      peak.process = Math.max(peak.process, largest?.rss ?? 0);
      if (reading.compressor !== null) peak.compressor = Math.max(peak.compressor ?? 0, reading.compressor);
      if (reading.free < LIMITS.minFree) stop(`only ${reading.free}% of memory is free (the limit is ${LIMITS.minFree}%)`, reading, own);
      else if (reading.compressor !== null && reading.compressor > LIMITS.maxCompressor)
        stop(`the memory compressor holds ${reading.compressor}% of its limit (the limit is ${LIMITS.maxCompressor}%)`, reading, own);
      else if (wired > LIMITS.wired) stop(`wired memory grew by ${gigabytes(wired)} since the run started (the limit is ${gigabytes(LIMITS.wired)})`, reading, own);
      else if (swap > LIMITS.swap) stop(`swap in use grew by ${gigabytes(swap)} (the limit is ${gigabytes(LIMITS.swap)})`, reading, own);
      else if (largest && largest.rss > LIMITS.process)
        stop(`${nameOf(largest.command)} (pid ${largest.pid}) uses ${gigabytes(largest.rss)} (the limit is ${gigabytes(LIMITS.process)})`, reading, own);
    } catch (error) {
      console.error('[memory guard] Reading memory failed', error);
    } finally {
      busy = false;
    }
  }, 1_000);
  timer.unref();

  return async () => {
    clearInterval(timer);
    console.error(
      `[memory guard] Lowest free memory ${peak.lowestFree}% (started at ${start.free}%), wired memory +${gigabytes(peak.wired)}, ` +
        `swap +${gigabytes(peak.swap)}, largest test browser process ${gigabytes(peak.process)}` +
        (peak.compressor === null ? '.' : `, compressor up to ${peak.compressor}% of its limit.`)
    );
  };
}
