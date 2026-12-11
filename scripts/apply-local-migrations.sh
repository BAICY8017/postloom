#!/usr/bin/env bash
# 本机数据库独立记录迁移；每个文件与其版本记录在同一事务提交。
set -euo pipefail
container="${LOCAL_POSTGRES_CONTAINER:-workbench-database}"
database="${LOCAL_POSTGRES_DATABASE:-workbench}"
folder="${LOCAL_MIGRATIONS_DIR:-supabase/migrations}"
[[ "$container" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
[[ "$database" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
test -d "$folder"
# 版本记录表在 Supabase 云端由 CLI 建好，独立的本机库没有，第一次运行时要自己建。
# 放在这里而不是 local-database-bootstrap.sql：恢复脚本会先执行那个文件再 pg_restore，
# 备份里本来就带着这张表，提前建好会让恢复因「对象已存在」而整体回滚。
docker exec -i "$container" psql -U postgres -d "$database" -X -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY, statements text[], name text);
SQL
for file in "$folder"/*.sql; do
  test -f "$file" || continue
  filename=$(basename "$file" .sql)
  [[ "$filename" =~ ^([0-9]{14})_([a-zA-Z0-9_]+)$ ]] || exit 2
  version="${BASH_REMATCH[1]}"; name="${BASH_REMATCH[2]}"
  {
    printf "BEGIN;\nSELECT pg_advisory_xact_lock(76281031);\n"
    printf "SELECT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='%s') AS applied \\gset\n" "$version"
    printf '\\if :applied\n\\else\n'
    cat "$file"
    printf "\nINSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('%s','%s');\n" "$version" "$name"
    printf "NOTIFY pgrst, 'reload schema';\n"
    printf '\\endif\nCOMMIT;\n'
  } | docker exec -i "$container" psql -U postgres -d "$database" -X -q -v ON_ERROR_STOP=1 >/dev/null
  printf '本地迁移已核验：%s\n' "$filename"
done
