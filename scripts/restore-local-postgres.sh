#!/usr/bin/env bash
# 只恢复到空数据库；已有业务表时拒绝，不提供覆盖或清空选项。
set -euo pipefail
umask 077
archive="${1:?请提供本地数据库备份路径}"
container="${LOCAL_POSTGRES_CONTAINER:-workbench-database}"
database="${LOCAL_POSTGRES_DATABASE:-workbench}"
base=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
[[ "$container" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
[[ "$database" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
test -s "$archive"
tables=$(docker exec "$container" psql -U postgres -d "$database" -X -Atqc "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')")
if [[ "$tables" != 0 ]]; then printf '目标数据库不是空库，拒绝覆盖。\n' >&2; exit 1; fi
docker exec -i "$container" psql -U postgres -d "$database" -X -q -v ON_ERROR_STOP=1 < "$base/local-database-bootstrap.sql" >/dev/null
if ! docker exec -i "$container" pg_restore -U postgres -d "$database" --single-transaction --exit-on-error --no-owner < "$archive" >/dev/null 2>&1; then
  printf '恢复失败，数据事务已回滚，未将失败视为成功。\n' >&2
  exit 1
fi
printf '本地数据库恢复完成，请继续核对数据、权限和应用功能。\n'
