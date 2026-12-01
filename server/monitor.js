// System monitoring for the control panel: CPU, memory, responsiveness, traffic, network and disk,
// sampled every 2 seconds and kept for 5 minutes. Inside Docker (Linux) the container's own numbers come
// from its cgroup (CPU used and its limit, memory used and its limit) and /proc/net/dev (network);
// elsewhere those are left out and the process and host numbers remain.
const fs = require('fs');
const os = require('os');
const { monitorEventLoopDelay } = require('perf_hooks');

const SAMPLE_MS = 2000;
const KEEP = 150; // 5 minutes
const LOOP_RES_MS = 10;
const read = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return null; } };
const num = (v) => (v == null || v === '' || v === 'max' || !Number.isFinite(Number(v)) ? null : Number(v));

// cgroup v2 (current Docker) first, then v1. The roots can be moved for tests (MONITOR_CGROUP_ROOT, MONITOR_PROC_ROOT).
const CG2 = process.env.MONITOR_CGROUP_ROOT || '/sys/fs/cgroup';
const PROC = process.env.MONITOR_PROC_ROOT || '/proc';
const cgroup = read(`${CG2}/cpu.stat`) != null ? 'v2' : read(`${CG2}/cpuacct/cpuacct.usage`) != null ? 'v1' : null;
function containerCpuMicros() {
  if (cgroup === 'v2') return num(/usage_usec (\d+)/.exec(read(`${CG2}/cpu.stat`) || '')?.[1]);
  if (cgroup === 'v1') { const ns = num(read(`${CG2}/cpuacct/cpuacct.usage`)); return ns == null ? null : ns / 1000; }
  return null;
}
function cpuLimit() {
  if (cgroup === 'v2') {
    const [quota, period] = (read(`${CG2}/cpu.max`) || 'max').split(/\s+/);
    return num(quota) && num(period) ? num(quota) / num(period) : null;
  }
  if (cgroup === 'v1') {
    const quota = num(read(`${CG2}/cpu/cpu.cfs_quota_us`));
    const period = num(read(`${CG2}/cpu/cpu.cfs_period_us`));
    return quota > 0 && period ? quota / period : null;
  }
  return null;
}
function containerMemory() {
  if (cgroup === 'v2') return { used: num(read(`${CG2}/memory.current`)), limit: num(read(`${CG2}/memory.max`)) };
  if (cgroup === 'v1') {
    const limit = num(read(`${CG2}/memory/memory.limit_in_bytes`));
    return { used: num(read(`${CG2}/memory/memory.usage_in_bytes`)), limit: limit && limit < 2 ** 60 ? limit : null };
  }
  return { used: null, limit: null };
}
// Bytes received and sent on every network interface but loopback (inside a container: its own).
function netTotals() {
  const text = read(`${PROC}/net/dev`);
  if (!text) return null;
  let rx = 0;
  let tx = 0;
  for (const line of text.split('\n').slice(2)) {
    const [name, rest] = line.split(':');
    if (!rest || name.trim() === 'lo') continue;
    const f = rest.trim().split(/\s+/).map(Number);
    rx += f[0] || 0;
    tx += f[8] || 0;
  }
  return { rx, tx };
}
function hostCpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) { for (const v of Object.values(c.times)) total += v; idle += c.times.idle; }
  return { idle, total };
}
function disk(dir) {
  try { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}

// counters(): { requests, bytesIn, bytesOut, sockets } from the server, read at each sample.
function start({ dataDir, counters }) {
  const loop = monitorEventLoopDelay({ resolution: LOOP_RES_MS });
  loop.enable();
  const docker = fs.existsSync('/.dockerenv') || /docker|containerd|kubepods/.test(read(`${PROC}/1/cgroup`) || '');
  const info = {
    node: process.version, platform: `${os.type()} ${os.release()}`, arch: os.arch(), hostname: os.hostname(),
    cpuModel: os.cpus()[0]?.model?.replace(/\s+/g, ' ').trim() || '', cores: os.cpus().length,
    totalMem: os.totalmem(), docker, cgroup, startedAt: Date.now(),
  };
  const history = [];
  let prev = {
    t: process.hrtime.bigint(), cpu: process.cpuUsage(), ctr: containerCpuMicros(), host: hostCpuTimes(), net: netTotals(), c: counters(),
  };
  function sample() {
    const t = process.hrtime.bigint();
    const elapsedUs = Number(t - prev.t) / 1000;
    if (elapsedUs <= 0) return;
    const cpu = process.cpuUsage();
    const ctr = containerCpuMicros();
    const host = hostCpuTimes();
    const net = netTotals();
    const c = counters();
    const mem = process.memoryUsage();
    const cm = containerMemory();
    const sec = elapsedUs / 1e6;
    const hostTotal = host.total - prev.host.total;
    const s = {
      t: Date.now(),
      // % of one core (so 150 = one and a half cores busy)
      cpu: +(((cpu.user - prev.cpu.user + cpu.system - prev.cpu.system) / elapsedUs) * 100).toFixed(1),
      cpuCtr: ctr != null && prev.ctr != null ? +(((ctr - prev.ctr) / elapsedUs) * 100).toFixed(1) : null,
      // % of the whole host (all cores)
      cpuHost: hostTotal > 0 ? +((1 - (host.idle - prev.host.idle) / hostTotal) * 100).toFixed(1) : null,
      rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal,
      memCtr: cm.used, memCtrLimit: cm.limit, cpuLimit: cpuLimit(),
      // How late the server answers, beyond the measuring tick (LOOP_RES_MS): 0 = instantly.
      lag: +Math.max(0, loop.mean / 1e6 - LOOP_RES_MS).toFixed(1), lagMax: +Math.max(0, loop.percentile(99) / 1e6 - LOOP_RES_MS).toFixed(1),
      rps: +((c.requests - prev.c.requests) / sec).toFixed(1),
      appIn: Math.round((c.bytesIn - prev.c.bytesIn) / sec), appOut: Math.round((c.bytesOut - prev.c.bytesOut) / sec),
      netIn: net && prev.net ? Math.round((net.rx - prev.net.rx) / sec) : null, netOut: net && prev.net ? Math.round((net.tx - prev.net.tx) / sec) : null,
      sockets: c.sockets, load: os.loadavg()[0], freeMem: os.freemem(),
    };
    loop.reset();
    prev = { t, cpu, ctr, host, net, c };
    history.push(s);
    if (history.length > KEEP) history.shift();
  }
  setInterval(sample, SAMPLE_MS).unref();
  return {
    // For the control panel: what the machine is, the latest sample, and the last 5 minutes.
    snapshot() {
      return { info: { ...info, disk: disk(dataDir), uptime: Date.now() - info.startedAt }, now: history.at(-1) || null, history };
    },
  };
}

module.exports = { start };
