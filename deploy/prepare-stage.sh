#!/usr/bin/env bash
set -euo pipefail

deploy_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
project_root="$(cd -- "$deploy_dir/.." && pwd -P)"
build_dir="$project_root/dist"
site_dir="$project_root/.zcode-site"
stage_dir="$site_dir/stage"

if [[ ! -f "$build_dir/index.html" ]]; then
  printf '缺少 dist/index.html，请先执行 npm run build。\n' >&2
  exit 1
fi

mkdir -p -- "$site_dir"
if [[ "$(cd -- "$site_dir" && pwd -P)" != "$site_dir" || -L "$stage_dir" ]] ||
   [[ -d "$stage_dir" && "$(cd -- "$stage_dir" && pwd -P)" != "$stage_dir" ]]; then
  printf '打包目录指向其他位置，已停止：%s\n' "$stage_dir" >&2
  exit 1
fi

rm -rf -- "$stage_dir"
mkdir -- "$stage_dir"
sed 's/\r$//' "$deploy_dir/start.sh" > "$stage_dir/start.sh"
cp -- "$deploy_dir/static-server.mjs" "$stage_dir/static-server.mjs"
cp -R -- "$build_dir" "$stage_dir/dist"
printf '部署目录已准备好：%s\n' "$stage_dir"
