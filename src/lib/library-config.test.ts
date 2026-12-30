import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getLibraryConfigState,
  getLibraryRoot,
  LibraryConfigError,
  saveLibraryRootOverride,
  validateLibraryRoot,
} from './library-config';

const ENV_ROOT = 'LIBRARY_ROOT';
const ENV_CONFIG_PATH = 'LIBRARY_CONFIG_PATH';
const originalRoot = process.env[ENV_ROOT];
const originalConfigPath = process.env[ENV_CONFIG_PATH];

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'libretv-library-config-'));
  process.env[ENV_CONFIG_PATH] = path.join(tempDir, 'data', 'library.json');
  delete process.env[ENV_ROOT];
});

afterEach(async () => {
  if (originalRoot === undefined) delete process.env[ENV_ROOT];
  else process.env[ENV_ROOT] = originalRoot;
  if (originalConfigPath === undefined) delete process.env[ENV_CONFIG_PATH];
  else process.env[ENV_CONFIG_PATH] = originalConfigPath;
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe('媒体库目录配置', () => {
  it('未配置网页目录与环境变量时为空', () => {
    expect(getLibraryRoot()).toBeNull();
    expect(getLibraryConfigState()).toMatchObject({ root: null, source: null, envRoot: null });
  });

  it('仅环境变量时使用 LIBRARY_ROOT', () => {
    const envDir = path.join(tempDir, 'env');
    process.env[ENV_ROOT] = envDir;
    expect(getLibraryRoot()).toBe(path.resolve(envDir));
    expect(getLibraryConfigState()).toMatchObject({
      root: path.resolve(envDir),
      source: 'env',
      envRoot: path.resolve(envDir),
    });
  });

  it('网页配置优先于环境变量，清除后回退到环境变量', async () => {
    const envDir = path.join(tempDir, 'env');
    const webDir = path.join(tempDir, 'web');
    process.env[ENV_ROOT] = envDir;

    await saveLibraryRootOverride(path.resolve(webDir));
    expect(getLibraryConfigState()).toMatchObject({
      root: path.resolve(webDir),
      source: 'config',
      envRoot: path.resolve(envDir),
    });

    await saveLibraryRootOverride(null);
    expect(getLibraryConfigState()).toMatchObject({
      root: path.resolve(envDir),
      source: 'env',
    });
  });

  it('没有环境变量时清除网页配置后回到未配置', async () => {
    await saveLibraryRootOverride(path.join(tempDir, 'web'));
    expect(getLibraryRoot()).toBe(path.resolve(tempDir, 'web'));
    await saveLibraryRootOverride(null);
    expect(getLibraryRoot()).toBeNull();
  });

  it('损坏的配置文件被忽略', async () => {
    const configPath = process.env[ENV_CONFIG_PATH] as string;
    await fs.mkdir(path.dirname(configPath), { recursive: true });
    await fs.writeFile(configPath, '{ not json', 'utf8');
    process.env[ENV_ROOT] = path.join(tempDir, 'env');
    expect(getLibraryConfigState().source).toBe('env');
  });
});

describe('validateLibraryRoot', () => {
  it('拒绝相对路径、不存在的路径与文件', async () => {
    await expect(validateLibraryRoot('relative/path')).rejects.toBeInstanceOf(LibraryConfigError);
    await expect(validateLibraryRoot(path.join(tempDir, 'missing'))).rejects.toBeInstanceOf(LibraryConfigError);
    const file = path.join(tempDir, 'movie.mp4');
    await fs.writeFile(file, 'x');
    await expect(validateLibraryRoot(file)).rejects.toBeInstanceOf(LibraryConfigError);
  });

  it('接受存在的目录并返回规范化绝对路径', async () => {
    const dir = path.join(tempDir, 'movies');
    await fs.mkdir(dir);
    await expect(validateLibraryRoot(`  ${dir}/  `)).resolves.toBe(path.resolve(dir));
  });
});
