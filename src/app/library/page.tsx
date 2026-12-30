'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { api } from '@/lib/client-api';
import { libraryImageUrl, libraryPlaybackUrl } from '@/lib/library-playback';
import { requestShowSettings } from '@/components/source-manager';

export default function LibraryPage() {
  return (
    <Suspense>
      <LibraryContent />
    </Suspense>
  );
}

function LibraryContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { checked, verified, libraryEnabled, openLogin } = useAuth();
  const path = searchParams.get('path') || '';
  const [filter, setFilter] = useState('');

  const listing = useQuery({
    queryKey: ['library', path],
    queryFn: ({ signal }) => api.library(path, signal),
    enabled: checked && verified && libraryEnabled,
    staleTime: 30_000,
  });

  const entries = useMemo(() => {
    const q = filter.trim().toLocaleLowerCase();
    if (!q) return listing.data?.entries ?? [];
    return (listing.data?.entries ?? []).filter((entry) => entry.name.toLocaleLowerCase().includes(q));
  }, [filter, listing.data]);

  const parts = path ? path.split('/') : [];
  const goTo = (nextPath: string) => {
    const query = nextPath ? `?path=${encodeURIComponent(nextPath)}` : '';
    router.push(`/library${query}`, { scroll: false });
  };

  return (
    <div className="min-h-screen">
      <Header showSearch />
      <main className="max-w-6xl mx-auto px-4 py-6">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
          <div>
            <h1 className="text-2xl font-semibold text-content">局域网媒体库</h1>
            <p className="text-sm text-muted mt-1">浏览共享盘中的电影，选择文件即可播放。</p>
          </div>
          {verified && (
            <div className="flex items-center gap-2 w-full sm:w-auto">
              {libraryEnabled && (
                <input
                  className="input flex-1 sm:w-64"
                  aria-label="筛选当前文件夹"
                  placeholder="筛选当前文件夹..."
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              )}
              <button
                type="button"
                className="btn-ghost btn-sm shrink-0"
                onClick={() => requestShowSettings('prefs', 'library')}
                title="在设置中修改服务器媒体库目录"
              >
                <Icon name="gear" className="w-3.5 h-3.5" />
                目录设置
              </button>
            </div>
          )}
        </div>

        {!checked ? (
          <LoadingState label="正在检查访问状态..." />
        ) : !verified ? (
          <EmptyState
            title="登录后浏览媒体库"
            description="媒体库文件由 LibreTV 服务器提供，请先登录。"
            action={<button className="btn-primary btn-sm" onClick={openLogin}>登录</button>}
          />
        ) : !libraryEnabled ? (
          <div className="bg-surface-raised border border-line rounded-xl p-5">
            <h2 className="text-base font-medium text-content">还没有配置媒体目录</h2>
            <p className="text-sm text-muted mt-2 leading-relaxed">
              登录后可在「设置 → 偏好设置 → 媒体库」中填写服务器上的媒体目录；也可以由部署者通过环境变量{' '}
              <code className="text-content">LIBRARY_ROOT</code> 配置。SMB、NFS 等共享盘需先挂载到运行 LibreTV 的机器上。
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-4">
              {verified ? (
                <button
                  className="btn-primary btn-sm"
                  onClick={() => requestShowSettings('prefs', 'library')}
                >
                  设置媒体库目录
                </button>
              ) : (
                <button className="btn-primary btn-sm" onClick={openLogin}>
                  登录后设置
                </button>
              )}
            </div>
            <pre className="text-xs text-muted bg-chip rounded-lg p-3 mt-3 overflow-x-auto">LIBRARY_ROOT=/media</pre>
            <p className="text-xs text-faint mt-3">具体配置示例见 README 的「局域网媒体库」一节。</p>
          </div>
        ) : (
          <>
            <nav aria-label="文件夹路径" className="flex flex-wrap items-center gap-1.5 text-sm mb-4">
              <button className="text-accent hover:underline" onClick={() => goTo('')}>媒体库</button>
              {parts.map((part, index) => {
                const crumbPath = parts.slice(0, index + 1).join('/');
                return (
                  <span key={crumbPath} className="inline-flex items-center gap-1.5">
                    <span className="text-faint">/</span>
                    <button className="text-accent hover:underline" onClick={() => goTo(crumbPath)}>{part}</button>
                  </span>
                );
              })}
            </nav>

            {listing.isLoading ? (
              <LoadingState label="读取文件夹..." />
            ) : listing.isError ? (
              <ErrorState
                message={listing.error instanceof Error ? listing.error.message : '读取媒体库失败，请检查共享盘是否已挂载。'}
                onRetry={() => void listing.refetch()}
              />
            ) : entries.length === 0 ? (
              <EmptyState
                title={filter ? '当前文件夹没有匹配的电影' : '这个文件夹里没有可播放的视频'}
                description={filter ? undefined : '支持常见视频文件，例如 MP4、WebM、MKV、MOV、AVI 和 TS。'}
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {entries.map((entry) => {
                  if (entry.type === 'directory') {
                    return (
                      <button
                        key={entry.path}
                        className="flex items-center gap-3 text-left p-3 rounded-lg bg-surface-raised border border-line hover:border-accent/60 transition-colors"
                        onClick={() => goTo(entry.path)}
                      >
                        <LibraryCover cover={entry.cover} icon="folder" accent />
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-content">{entry.name}</span>
                          <span className="block text-xs text-faint mt-0.5">文件夹</span>
                        </span>
                      </button>
                    );
                  }
                  const title = entry.name.replace(/\.[^.]+$/, '');
                  const watchParams = new URLSearchParams({
                    library: '1',
                    source: 'local-library',
                    id: entry.path,
                    title,
                    url: libraryPlaybackUrl(entry.path),
                  });
                  return (
                    <Link
                      key={entry.path}
                      href={`/watch?${watchParams.toString()}`}
                      className="flex items-center gap-3 text-left p-3 rounded-lg bg-surface-raised border border-line hover:border-accent/60 transition-colors"
                    >
                      <LibraryCover cover={entry.cover} icon="film" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-content">{title}</span>
                        <span className="block text-xs text-faint mt-0.5">{formatBytes(entry.size || 0)}</span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}

            {parts.length > 0 && (
              <button className="btn-ghost btn-sm mt-4" onClick={() => goTo(parts.slice(0, -1).join('/'))}>
                返回上一级
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/** 封面缩略图：有图片时显示海报，否则回退到文件夹/影片图标 */
function LibraryCover({
  cover,
  icon,
  accent = false,
}: {
  cover?: string;
  icon: 'folder' | 'film';
  accent?: boolean;
}) {
  if (cover) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={libraryImageUrl(cover)}
        alt=""
        loading="lazy"
        className="w-14 h-20 shrink-0 rounded-md object-cover bg-chip border border-line"
      />
    );
  }
  return (
    <span className="w-14 h-20 shrink-0 rounded-md bg-chip flex items-center justify-center">
      <Icon name={icon} className={`w-6 h-6 ${accent ? 'text-accent' : 'text-muted'}`} />
    </span>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
