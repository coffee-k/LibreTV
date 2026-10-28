#!/bin/bash
# LibreTV 停止脚本
PID=$(lsof -ti :8080 2>/dev/null)
if [ -n "$PID" ]; then
  kill $PID && echo "LibreTV 已停止 (PID $PID)"
else
  echo "LibreTV 未在运行"
fi
