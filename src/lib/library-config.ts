import { constants as fsConstants, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export class LibraryConfigError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export type LibraryConfigSource = 'config' | 'env';

export interface LibraryConfigState {
  /** 当前生效的媒体库根目录（网页配置优先，其次环境变量） */
  root: string | null;
  /** 生效来源：网页配置 / 环境变量 LIBRARY_ROOT；未配置为 null */
  source: LibraryConfigSource | null;
  /** 环境变量 LIBRARY_ROOT 的值（清除网页配置后回退到这里） */
  envRoot: string | null;
  /** 网页配置文件的保存路径 */
  configPath: string;
}

/** 网页配置的保存位置：LIBRARY_CONFIG_PATH 可覆盖，默认 <项目根>/data/library.json */
export function getLibraryConfigPath(): string {
  const configured = process.env.LIBRARY_CONFIG_PATH?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), 'data', 'library.json');
}

function getEnvRoot(): string | null {
  const configured = process.env.LIBRARY_ROOT?.trim();
  return configured ? path.resolve(configured) : null;
}

/** 读取网页保存的目录覆盖值；文件不存在或损坏时返回 null */
export function readLibraryRootOverride(): string | null {
  try {
    const raw = readFileSync(getLibraryConfigPath(), 'utf8');
    const parsed = JSON.parse(raw) as { root?: unknown };
    if (typeof parsed.root !== 'string') return null;
    const trimmed = parsed.root.trim();
    return trimmed ? path.resolve(trimmed) : null;
  } catch {
    return null;
  }
}

/** 生效的媒体库根目录：网页配置优先于 LIBRARY_ROOT */
export function getLibraryRoot(): string | null {
  return readLibraryRootOverride() ?? getEnvRoot();
}

export function getLibraryConfigState(): LibraryConfigState {
  const envRoot = getEnvRoot();
  const override = readLibraryRootOverride();
  return {
    root: override ?? envRoot,
    source: override ? 'config' : envRoot ? 'env' : null,
    envRoot,
    configPath: getLibraryConfigPath(),
  };
}

/** 校验网页提交的目录：绝对路径、存在、是目录且可读 */
export async function validateLibraryRoot(input: string): Promise<string> {
  const trimmed = input.trim();
  if (!trimmed) throw new LibraryConfigError('请输入目录路径', 400);
  if (trimmed.includes('\0')) throw new LibraryConfigError('目录路径包含非法字符', 400);
  if (!path.isAbsolute(trimmed)) {
    throw new LibraryConfigError('请填写服务器上的绝对路径，例如 /Volumes/家庭共享/视频', 400);
  }
  const resolved = path.resolve(trimmed);
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new LibraryConfigError('目录不存在，请检查路径或共享盘挂载状态', 400);
    }
    throw new LibraryConfigError('无法访问该目录，请检查权限', 403);
  }
  if (!stat.isDirectory()) throw new LibraryConfigError('该路径不是文件夹', 400);
  try {
    await fs.access(resolved, fsConstants.R_OK | fsConstants.X_OK);
  } catch {
    throw new LibraryConfigError('目录不可读取，请检查服务器权限', 403);
  }
  return resolved;
}

/** 保存网页配置；root 为 null 时清除网页配置（回退到环境变量） */
export async function saveLibraryRootOverride(root: string | null): Promise<void> {
  const configPath = getLibraryConfigPath();
  if (root === null) {
    try {
      await fs.unlink(configPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return;
  }
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  const tempPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify({ root }, null, 2)}\n`, 'utf8');
  try {
    await fs.rename(tempPath, configPath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}
