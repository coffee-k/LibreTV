import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import {
  getLibraryConfigState,
  LibraryConfigError,
  saveLibraryRootOverride,
  validateLibraryRoot,
} from '@/lib/library-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 读取媒体库目录配置（当前生效值、来源与环境变量回退值） */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  return NextResponse.json(getLibraryConfigState(), { headers: { 'Cache-Control': 'no-store' } });
}

/** 保存媒体库目录；root 为 null 或空串时清除网页配置，回退到 LIBRARY_ROOT */
export async function PUT(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('请求格式错误', 400);
  }
  const raw = body && typeof body === 'object' ? (body as { root?: unknown }).root : undefined;
  if (raw !== null && typeof raw !== 'string') return jsonError('缺少 root 字段', 400);

  try {
    if (raw === null || raw.trim() === '') {
      await saveLibraryRootOverride(null);
    } else {
      const validated = await validateLibraryRoot(raw);
      await saveLibraryRootOverride(validated);
    }
    return NextResponse.json(getLibraryConfigState(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof LibraryConfigError) return jsonError(error.message, error.status);
    return jsonError('保存媒体库配置失败，请检查 data 目录写权限（或设置 LIBRARY_CONFIG_PATH）', 500);
  }
}
