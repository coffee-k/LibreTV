import type { SourceConfig } from './types';

/**
 * 部署者通过 DEFAULT_SOURCES 环境变量预置的采集站。
 * 格式为 JSON 数组：[{"name":"源名","url":"https://.../api.php/provide/vod","detail":"https://...","isAdult":false}]
 * 解析失败时告警并整体忽略，不影响站点运行。
 */
export function getEnvSources(): SourceConfig[] {
  const raw = process.env.DEFAULT_SOURCES;
  if (!raw || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('必须是 JSON 数组');
    const list: SourceConfig[] = parsed.map((item, i) => {
      if (typeof item !== 'object' || item === null) {
        throw new Error(`第 ${i + 1} 项不是对象`);
      }
      const { name, url, detail, isAdult } = item as Record<string, unknown>;
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error(`第 ${i + 1} 项缺少 name`);
      }
      if (typeof url !== 'string' || !/^https?:\/\//.test(url.trim())) {
        throw new Error(`第 ${i + 1} 项的 url 必须以 http:// 或 https:// 开头`);
      }
      const normalizedUrl = url.trim().replace(/\/+$/, '');
      return {
        // key 必须跟着 URL 走：若用数组下标（env_0/env_1…），部署者调整 DEFAULT_SOURCES
        // 的顺序或增删条目后，浏览器里已存的「勾选状态 / 源健康度」会落到别的源身上
        // （旧的第 3 个源连续失败的停用记录会套到新的第 3 个源上）。按 URL 派生后，
        // 条目顺序变化不影响既有源，新增 URL 得到全新 key，首次出现自动勾选。
        key: `env_${stableKey(normalizedUrl)}`,
        name: name.trim(),
        url: normalizedUrl,
        detail: typeof detail === 'string' && detail.trim() ? detail.trim() : undefined,
        isAdult: isAdult === true,
      };
    });
    return list;
  } catch (err) {
    console.warn('[LibreTV] DEFAULT_SOURCES 解析失败，已忽略：', err instanceof Error ? err.message : err);
    return [];
  }
}

/** 由 URL 生成稳定的短 key（djb2 32bit，base36；与 m3u-parser 的 stableId 同风格） */
function stableKey(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
