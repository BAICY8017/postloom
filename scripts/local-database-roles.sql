-- 只对独立本地数据库执行。运行时角色没有超级用户、建库或建角色权限。
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='workbench_rest') THEN CREATE ROLE workbench_rest LOGIN NOINHERIT; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='workbench_auth') THEN CREATE ROLE workbench_auth LOGIN BYPASSRLS; END IF;
END $$;
GRANT service_role TO workbench_rest;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public,extensions TO service_role,workbench_auth;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
GRANT USAGE ON SCHEMA auth,local_auth TO workbench_auth;
GRANT SELECT,INSERT,UPDATE ON auth.users TO workbench_auth;
GRANT SELECT(user_id,status) ON auth.mfa_factors TO workbench_auth;
GRANT SELECT ON public.membership,public.tenant,public.app_user TO workbench_auth;
-- SELECT FOR UPDATE 核验成员时需要列级 UPDATE 权限。
GRANT UPDATE(status) ON public.membership TO workbench_auth;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA local_auth TO workbench_auth;
REVOKE ALL ON SCHEMA local_auth FROM anon,authenticated,service_role,workbench_rest;
COMMIT;
