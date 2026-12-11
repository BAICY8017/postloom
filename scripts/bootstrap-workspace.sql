-- 创建工作区和首位管理员。先应用 supabase/migrations/，并在 Supabase Authentication
-- 里创建管理员账号（数据库触发器会建立对应的应用用户），再用 psql 运行本脚本：
--
--   psql "$DIRECT_URL" -X -v workspace_slug=workspace -v workspace_name='我的内容工作台' \
--     -v admin_user_id='<用户 UUID>' -f scripts/bootstrap-workspace.sql
--
-- 可以重复运行：已存在的工作区、成员和已填写的配置都不会被覆盖。
\set ON_ERROR_STOP on
begin;

insert into public.tenant (slug, name)
values (:'workspace_slug', :'workspace_name')
on conflict (slug) do nothing;

select id as workspace_id from public.tenant
where slug = :'workspace_slug' and status = 'active' \gset

-- 查不到用户时 admin_id 不会被赋值，下一句会报错并回滚，不会留下没有管理员的工作区。
select id as admin_id
from public.app_user where id = :'admin_user_id'::uuid and status = 'active' \gset

insert into public.membership (tenant_id, user_id, role)
values (:'workspace_id', :'admin_id', 'admin')
on conflict (user_id, tenant_id) do nothing;

select public.seed_workspace(:'workspace_id');

commit;
\echo 工作区编号 :workspace_id
