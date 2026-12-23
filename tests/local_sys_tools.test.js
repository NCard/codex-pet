const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  formatBytes,
  formatUptime,
  getLocalSystemSummary,
  parseTasklistCsv,
  parseNetstatOutput,
  inspectLocalPort
} = require('../src/utils/local_sys_tools');

test('formatBytes and formatUptime format values cleanly', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024 * 1024 * 16), '16.0 MB');
  assert.equal(formatUptime(90061), '1 天 1 小時 1 分鐘');
  assert.equal(formatUptime(125), '2 分鐘');
});

test('getLocalSystemSummary produces pure local markdown summary with CPU, RAM, disk, and IPv4', () => {
  const mockOs = {
    totalmem: () => 16 * 1024 ** 3,
    freemem: () => 4 * 1024 ** 3,
    cpus: () => [{ model: 'Intel Core i7' }, { model: 'Intel Core i7' }],
    hostname: () => 'DEV-PC',
    platform: () => 'win32',
    release: () => '10.0.22631',
    uptime: () => 7260,
    networkInterfaces: () => ({
      WiFi: [
        { family: 'IPv4', internal: false, address: '192.168.1.42' },
        { family: 'IPv4', internal: true, address: '127.0.0.1' }
      ]
    })
  };
  const mockFs = {
    statfsSync: () => ({ blocks: 1000, bavail: 400, bsize: 1024 ** 3 })
  };

  const res = getLocalSystemSummary({ osModule: mockOs, fsModule: mockFs, targetPath: 'C:\\' });
  assert.equal(res.memPercent, 75);
  assert.equal(res.cpuCores, 2);
  assert.match(res.markdown, /DEV-PC/);
  assert.match(res.markdown, /192\.168\.1\.42/);
  assert.match(res.markdown, /不上傳雲端/);
});

test('parseNetstatOutput and parseTasklistCsv match port and resolve process names', () => {
  const netstatSample = [
    '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       4321',
    '  TCP    127.0.0.1:3000         0.0.0.0:0              LISTENING       9876',
    '  UDP    0.0.0.0:8080           *:*                                    4321'
  ].join('\n');
  const tasklistSample = [
    '"node.exe","4321","Console","1","48,000 K"',
    '"java.exe","9876","Console","1","256,000 K"'
  ].join('\n');

  const pidMap = parseTasklistCsv(tasklistSample);
  assert.equal(pidMap.get(4321), 'node.exe');
  assert.equal(pidMap.get(9876), 'java.exe');

  const port8080 = parseNetstatOutput(netstatSample, 8080);
  assert.equal(port8080.length, 2);
  assert.equal(port8080[0].pid, 4321);

  const res = inspectLocalPort('8080', {
    execFileSyncFn: (cmd) => (cmd.startsWith('netstat') ? netstatSample : tasklistSample)
  });
  assert.equal(res.ok, true);
  assert.equal(res.port, 8080);
  assert.match(res.markdown, /node\.exe/);
  assert.match(res.markdown, /4321/);

  const invalid = inspectLocalPort('abc; rm -rf /');
  assert.equal(invalid.ok, false);
  assert.match(invalid.markdown, /有效的埠號/);
});
