#!/usr/bin/env bash
# 只备份本机容器。先验证再原子改名，失败不会被当成可恢复备份。
set -euo pipefail
umask 077

container="${LOCAL_POSTGRES_CONTAINER:-workbench-database}"
database="${LOCAL_POSTGRES_DATABASE:-workbench}"
# 默认落在仓库内已被 .gitignore 忽略的 backups/ 下，不假设服务器上有某个固定目录；
# 按脚本位置换算成绝对路径，从哪个目录调用都落在同一处。
base=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
destination="${LOCAL_POSTGRES_BACKUP_DIR:-$base/backups/local-postgres}"
[[ "$container" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
[[ "$database" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
[[ "$destination" = /* ]] || exit 2
install -d -m 700 "$destination"
pending=$(mktemp "$destination/.pending.XXXXXXXX")
trap 'rm -f -- "$pending"' EXIT
docker exec "$container" pg_dump -U postgres -d "$database" --format=custom > "$pending"
# 不打印归档目录，避免函数定义等内容进入日志。
docker exec -i "$container" pg_restore --list < "$pending" >/dev/null
test -s "$pending"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
target="$destination/$database-$stamp-$(basename "$pending" | cut -d. -f3).dump"
mv -n -- "$pending" "$target"
test ! -e "$pending"
chmod 600 "$target"
# 仅在本次备份成功后清理本工具超过两周的归档，不触及迁移前备份。
find "$destination" -maxdepth 1 -type f -name "$database-*.dump" -mtime +14 -delete
printf '本地数据库备份完成：%s\n' "$target"
