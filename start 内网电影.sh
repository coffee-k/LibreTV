#!/bin/bash
# LibreTV 启动脚本
cd "$(dirname "$0")"
if lsof -i :8080 >/dev/null 2>&1; then
  echo "LibreTV 已在运行 (http://localhost:8080)"
  exit 0
fi
# 双击或非交互执行时 PATH 里可能没有 nvm 的 npm，先尝试加载 nvm
if ! command -v npm >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh"
fi

if command -v npm >/dev/null 2>&1; then
  nohup npm start > libretv.log 2>&1 &
else
  echo "未找到 npm，请先安装 Node.js（或确认 nvm 已配置）" >&2
  exit 1
fi
echo "LibreTV 已启动: http://localhost:8080 (日志: libretv.log)"
