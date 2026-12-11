-- 用于在空集群恢复本地备份前建立授权对象；不包含任何密码。
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='workbench_rest') THEN CREATE ROLE workbench_rest LOGIN NOINHERIT; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='workbench_auth') THEN CREATE ROLE workbench_auth LOGIN BYPASSRLS; END IF;
END $$;
