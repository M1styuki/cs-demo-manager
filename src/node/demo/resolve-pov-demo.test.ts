import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { checkDemoLocation, inspectLibraryDemo, removeDemoFiles } from './resolve-pov-demo';

vi.mock('csdm/node/settings/get-settings', () => ({ getSettings: vi.fn() }));
vi.mock('./get-demo-checksum-from-demo-path', () => ({ getDemoChecksumFromDemoPath: () => Promise.resolve('cafe') }));

describe('workbench demo management', () => {
  let root: string;
  let folder: string;
  let filePath: string;
  const folders = () => [{ path: folder, includeSubFolders: false }];
  const inspect = () => inspectLibraryDemo({ filePath, checksum: 'cafe' }, folders());
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(tmpdir(), 'csdm-test-files-'));
    folder = path.join(root, 'demos');
    await fs.mkdir(folder);
    filePath = path.join(folder, 'match.one.dem');
    for (const suffix of ['', '.info', '.vdm', '.info.keep']) await fs.writeFile(filePath + suffix, 'fixture');
  });
  afterEach(async () => fs.rm(root, { recursive: true, force: true }));
  it('keeps the original on reset and never removes look-alikes', async () => {
    const target = await inspect();
    expect(target.companions).toHaveLength(2);
    await removeDemoFiles(target, false, folders());
    expect((await fs.readdir(folder)).sort()).toEqual(['match.one.dem', 'match.one.dem.info.keep']);
    expect(await fs.readFile(filePath, 'utf8')).toBe('fixture');
  });
  it('deletes only the chosen demo and its exact companions in permanent mode', async () => {
    await fs.writeFile(path.join(folder, 'match.one.vdm'), 'unrelated');
    await fs.writeFile(path.join(folder, 'match.two.dem'), 'other');
    await removeDemoFiles(await inspect(), true, folders());
    expect((await fs.readdir(folder)).sort()).toEqual(['match.one.dem.info.keep', 'match.one.vdm', 'match.two.dem']);
  });
  it('refuses changed companions before deleting anything', async () => {
    const target = await inspect();
    await fs.writeFile(filePath + '.vdm', 'fixture changed after review');
    await expect(removeDemoFiles(target, true, folders())).rejects.toThrow();
    expect(await fs.readdir(folder)).toHaveLength(4);
  });
  it('rejects an outdated index, replacement files, directories and non-demo files', async () => {
    const target = await inspect();
    await expect(inspectLibraryDemo({ filePath, checksum: 'bad' }, folders())).rejects.toThrow();
    await fs.writeFile(filePath, 'replacement demo');
    await expect(removeDemoFiles(target, true, folders())).rejects.toThrow();
    await expect(checkDemoLocation(filePath + '.info', folders())).rejects.toThrow();
    await fs.unlink(filePath + '.info');
    await fs.mkdir(filePath + '.info');
    await expect(inspect()).rejects.toThrow();
    expect(await fs.readFile(filePath, 'utf8')).toBe('replacement demo');
  });
  it('respects recursion and rejects look-alike directories and escaping junctions', async () => {
    const outside = path.join(root, 'demos-other');
    const nested = path.join(folder, 'season');
    await fs.mkdir(outside);
    await fs.mkdir(nested);
    const local = path.join(nested, 'e.dem'),
      foreign = path.join(outside, 'e.dem');
    await fs.writeFile(local, 'ok');
    await fs.writeFile(foreign, 'no');
    const recursive = [{ path: folder, includeSubFolders: true }];
    await expect(checkDemoLocation(local, folders())).rejects.toThrow();
    await expect(checkDemoLocation(local, recursive)).resolves.toMatchObject({ source: local });
    await expect(checkDemoLocation(foreign, recursive)).rejects.toThrow();
    const redirect = path.join(folder, 'link');
    await fs.symlink(outside, redirect, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(checkDemoLocation(path.join(redirect, 'e.dem'), recursive)).rejects.toThrow();
    await expect(checkDemoLocation('e.dem', recursive)).rejects.toThrow();
  });
});
