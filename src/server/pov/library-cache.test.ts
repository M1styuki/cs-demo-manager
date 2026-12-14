import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it } from 'vite-plus/test';
import { clearAnalyzerPaths, planCacheRemoval, removeCacheFiles } from './library-cache';

describe('project cache scope', () => {
  let root: string;
  const key = '1'.repeat(64);
  const other = '2'.repeat(64);
  const checksum = '123456789abcdef0';
  const project = key + '.json',
    marker = checksum + '.sha256';
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(tmpdir(), 'csdm-test-cache-'));
    await fs.writeFile(path.join(root, project), '{}');
    await fs.writeFile(path.join(root, other + '.json'), '{}');
    await fs.writeFile(path.join(root, marker), 'positions-v1:' + key);
    await fs.writeFile(path.join(root, 'a.sha256'), other);
    await fs.writeFile(path.join(root, 'settings.json'), 'unrelated');
    await fs.writeFile(path.join(root, project + '.keep'), 'unrelated');
  });
  afterEach(async () => fs.rm(root, { recursive: true, force: true }));
  it('redacts exact historical analyzer paths in place, retaining unrelated diagnostics', async () => {
    const log = path.join(root, 'csdm.log');
    const first = path.join(root, '测试 回合.dem');
    const next = path.join(root, '测试 回合.dem.copy.dem');
    const prefix = 'date | LOG | server | starting demo analyzer with command "tool" -demo-path="';
    const before = [prefix + first + '"', 'ordinary log entry for a different feature', prefix + next + '"', ''].join(
      '\n',
    );
    await fs.writeFile(log, before);
    await clearAnalyzerPaths(log, first);
    const one = await fs.readFile(log, 'utf8');
    expect(one).toBe(before.replace(first, ' '.repeat(Buffer.byteLength(first))));
    await fs.appendFile(log, 'later message\n');
    await clearAnalyzerPaths(log);
    expect(await fs.readFile(log, 'utf8')).toBe(
      one.replace(next, ' '.repeat(Buffer.byteLength(next))) + 'later message\n',
    );
  });
  it('leaves missing logs absent and refuses linked logs', async () => {
    const log = path.join(root, 'csdm.log');
    await clearAnalyzerPaths(log);
    expect(await fs.readdir(root)).not.toContain('csdm.log');
    const sample = path.join(root, 'settings.json');
    await fs.link(sample, log);
    await expect(clearAnalyzerPaths(log)).rejects.toThrow();
    expect(await fs.readFile(sample, 'utf8')).toBe('unrelated');
  });
  it('clears a single project and checksum while preserving neighbours', async () => {
    const plan = await planCacheRemoval(root, { key, checksum });
    expect(plan.checksums).toEqual([checksum]);
    expect(await removeCacheFiles(plan)).toBe(false);
    expect((await fs.readdir(root)).sort()).toEqual([project + '.keep', other + '.json', 'a.sha256', 'settings.json']);
  });
  it('does not invalidate another file with the same header checksum', async () => {
    const plan = await planCacheRemoval(root, { key: other, checksum });
    expect(plan.checksums).toEqual([]);
    expect(plan.files).toEqual([path.join(root, other + '.json')]);
  });
  it('recognizes legacy imports and clears orphaned workbench data without arbitrary recursion', async () => {
    expect((await planCacheRemoval(root, { key: other, checksum: 'a' })).checksums).toEqual(['a']);
    const scratch = path.join(root, 'parse-Z2TEab');
    await fs.mkdir(scratch);
    await fs.writeFile(path.join(scratch, 'rounds.csv'), 'fixture');
    await fs.writeFile(path.join(root, project + '.' + randomUUID()), 'temporary project');
    const plan = await planCacheRemoval(root);
    expect(plan.checksums.sort()).toEqual([checksum, 'a']);
    expect(await removeCacheFiles(plan)).toBe(false);
    expect((await fs.readdir(root)).sort()).toEqual([project + '.keep', 'settings.json']);
  });
});
