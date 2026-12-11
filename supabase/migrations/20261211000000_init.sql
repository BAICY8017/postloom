-- ============================================================
-- Postloom · 起始数据库结构
--
-- 由内部版本的全部历史迁移合并而成，去掉了未随通用版提供的模块
-- 和原品牌数据；在空的 PostgreSQL 16 上应用并与合并前逐项比对过。
-- 目标环境是 Supabase（需要它预置的 auth schema 和 anon /
-- authenticated / service_role 角色）。之后的结构变更一律新增迁移，
-- 不回头改这个文件。
--
-- 应用后运行 scripts/bootstrap-workspace.sql 创建工作区和首位管理员。
-- ============================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

-- 导出的定义都写了完整 schema 名；函数体在创建时不解析，引用顺序不受限。
set check_function_bodies = false;
set search_path = '';

CREATE SCHEMA local_auth;

CREATE FUNCTION public.append_motion_poster_accounts(p_tenant uuid, p_project uuid, p_accounts uuid[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v public.video_project; c public.content_item; a public.social_account; aid uuid;
begin
 select * into v from public.video_project where tenant_id=p_tenant and id=p_project for update;
 if v.id is null or not v.publish_locked or v.status<>'done' or v.output_key is null or v.content_id is null then raise exception '成片尚未确认'; end if;
 select * into c from public.content_item where tenant_id=p_tenant and id=v.content_id for update;
 if c.id is null or coalesce(trim(c.master_caption),'')='' then raise exception '缺少原正文'; end if;
 if coalesce(cardinality(p_accounts),0)=0 or cardinality(p_accounts)>20 then raise exception '请选择账号'; end if;
 foreach aid in array p_accounts loop
  select * into a from public.social_account where tenant_id=p_tenant and id=aid and enabled=true;
  if a.id is null or not exists(select 1 from public.platform_spec s where s.id=a.spec_id and s.platform in ('youtube','tiktok','instagram')) or (a.language<>v.language and v.language not in ('zh-TW','en')) then raise exception '账号不支持本成片'; end if;
  if exists(select 1 from public.publish_task where tenant_id=p_tenant and content_id=v.content_id and account_id=aid) then continue; end if;
  -- 若曾留下孤立渲染，不覆盖它；要求运营核对，避免把旧正文当作本次版本。
  if exists(select 1 from public.content_render where tenant_id=p_tenant and content_id=v.content_id and account_id=aid) then raise exception '此账号已有成品，请核对原记录'; end if;
  insert into public.content_render(tenant_id,content_id,account_id,spec_id,language,engine,status,image_keys,cover_key,caption,hashtags,rendered_at)
  values(p_tenant,v.content_id,aid,a.spec_id,v.language,'video','done',array[v.output_key],v.cover_key,c.master_caption,c.master_hashtags,now());
  insert into public.publish_task(tenant_id,content_id,account_id,created_by) values(p_tenant,v.content_id,aid,v.created_by);
 end loop;
 update public.content_item set account_ids=array(select distinct x from unnest(coalesce(account_ids,'{}'::uuid[])||p_accounts) x), updated_at=now() where tenant_id=p_tenant and id=c.id;
end;
$$;

CREATE FUNCTION public.bump_picked(p_ids uuid[]) RETURNS void
    LANGUAGE sql
    AS $$
  update public.asset_material
  set picked_count = picked_count + 1
  where id = any(p_ids);
$$;

CREATE FUNCTION public.bump_rejected(p_ids uuid[]) RETURNS void
    LANGUAGE sql
    AS $$
  update public.asset_material
  set rejected_count = rejected_count + 1
  where id = any(p_ids);
$$;

CREATE FUNCTION public.bump_used(p_ids uuid[]) RETURNS void
    LANGUAGE sql
    AS $$
  update public.asset_material
  set used_count   = used_count + 1,
      last_used_at = now()
  where id = any(p_ids);
$$;

CREATE FUNCTION public.change_team_member(p_tenant uuid, p_actor uuid, p_member uuid, p_role text DEFAULT NULL::text, p_status text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  target public.membership%rowtype;
begin
  if p_role is not null and p_role not in ('admin', 'member') then raise exception '请选择管理员或运营人员'; end if;
  if p_status is not null and p_status not in ('active', 'disabled') then raise exception '请选择启用或停用'; end if;
  if p_role is null and p_status is null then raise exception '没有需要修改的内容'; end if;
  perform id from public.membership where tenant_id = p_tenant order by id for update;
  if not exists(select 1 from public.membership where tenant_id = p_tenant and user_id = p_actor and role = 'admin' and status = 'active') then
    raise exception '只有管理员可以管理成员';
  end if;
  select * into target from public.membership where tenant_id = p_tenant and id = p_member;
  if not found then raise exception '成员不存在'; end if;
  if target.user_id = p_actor and (p_role = 'member' or p_status = 'disabled') then
    raise exception '不能降级或停用自己，请先让另一个人成为管理员';
  end if;
  if target.role = 'admin' and target.status = 'active' and (p_role = 'member' or p_status = 'disabled')
    and not exists(select 1 from public.membership where tenant_id = p_tenant and role = 'admin' and status = 'active' and id <> p_member) then
    raise exception '至少要保留一个管理员';
  end if;
  update public.membership set role = coalesce(p_role, role), status = coalesce(p_status, status)
    where tenant_id = p_tenant and id = p_member;
end;
$$;

CREATE TABLE public.content_page (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    content_id uuid NOT NULL,
    page_no integer NOT NULL,
    role text DEFAULT '内容页'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    subtitle text DEFAULT ''::text NOT NULL,
    bullets text[] DEFAULT '{}'::text[] NOT NULL,
    visual_brief text DEFAULT ''::text NOT NULL,
    reference_material_id uuid,
    prompt text DEFAULT ''::text NOT NULL,
    prompt_note text DEFAULT ''::text NOT NULL,
    brand_layout jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    progress integer DEFAULT 0 NOT NULL,
    image_key text,
    generated_material_id uuid,
    error_msg text,
    retry_count integer DEFAULT 0 NOT NULL,
    queued_at timestamp with time zone,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    prompt_sections jsonb DEFAULT '{}'::jsonb NOT NULL,
    background_material_id uuid,
    background_mode text DEFAULT 'generate'::text NOT NULL,
    layout_analysis jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT content_page_background_mode_check CHECK ((background_mode = ANY (ARRAY['library'::text, 'generate'::text]))),
    CONSTRAINT content_page_page_no_check CHECK (((page_no >= 1) AND (page_no <= 99))),
    CONSTRAINT content_page_progress_check CHECK (((progress >= 0) AND (progress <= 100))),
    CONSTRAINT content_page_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'queued'::text, 'running'::text, 'compositing'::text, 'done'::text, 'failed'::text])))
);

COMMENT ON TABLE public.content_page IS 'AIGC 内容包的页面；每页独立参考图、提示词、图片和后台生成状态';

COMMENT ON COLUMN public.content_page.prompt_sections IS '生图提示词分区：theme/content/style/control/brand；prompt 为拼接后的兼容快照';

COMMENT ON COLUMN public.content_page.background_material_id IS '本页从自有图库选择的发布背景；与外部灵感参考严格分开';

COMMENT ON COLUMN public.content_page.background_mode IS 'library=直接使用图库背景，generate=根据策划和灵感生成新摄影背景';

COMMENT ON COLUMN public.content_page.layout_analysis IS '底图完成后分析出的实际文字/品牌安全区和明暗，不在生成前猜位置';

CREATE FUNCTION public.claim_content_page_job() RETURNS SETOF public.content_page
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- 先把重试耗尽的卡死任务标成失败，别再领
  update public.content_page
  set status = 'failed', progress = 0,
      error_msg = '连续 3 次生成未完成（进程可能在处理时崩溃），请重做或换背景',
      finished_at = now(), updated_at = now()
  where status in ('running','compositing')
    and updated_at < now() - interval '10 minutes'
    and retry_count >= 3;

  return query
  update public.content_page p
  set status = 'running', progress = 12, started_at = now(), updated_at = now(),
      error_msg = null, retry_count = p.retry_count + 1
  where p.id = (
    select q.id from public.content_page q
    where (q.status = 'queued'
       or (q.status in ('running','compositing') and q.updated_at < now() - interval '10 minutes'))
      and q.retry_count < 3
    order by q.queued_at nulls first, q.page_no
    for update skip locked
    limit 1
  )
  returning p.*;
end;
$$;

CREATE FUNCTION public.claim_content_page_job(p_tenant uuid) RETURNS SETOF public.content_page
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
 update public.content_page set status='failed',progress=0,
  error_msg='连续 3 次生成未完成，请重做或换背景',finished_at=now(),updated_at=now()
 where tenant_id=p_tenant and status in ('running','compositing')
  and updated_at<now()-interval '10 minutes' and retry_count>=3;
 return query update public.content_page p set status='running',progress=12,started_at=now(),updated_at=now(),error_msg=null,retry_count=p.retry_count+1
 where p.tenant_id=p_tenant and p.id=(select q.id from public.content_page q
  where q.tenant_id=p_tenant and (q.status='queued' or (q.status in ('running','compositing') and q.updated_at<now()-interval '10 minutes'))
   and q.retry_count<3 order by q.queued_at nulls first,q.page_no for update skip locked limit 1)
 returning p.*;
end;
$$;

CREATE TABLE public.video_project (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    title text DEFAULT '未命名短视频'::text NOT NULL,
    brief text DEFAULT ''::text NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    source_assets jsonb DEFAULT '[]'::jsonb NOT NULL,
    plan jsonb DEFAULT '[]'::jsonb NOT NULL,
    duration_seconds integer DEFAULT 30 NOT NULL,
    output_key text,
    cover_key text,
    content_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    error_msg text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    output_format text DEFAULT 'vertical'::text NOT NULL,
    cover_segment integer DEFAULT 0 NOT NULL,
    music_mood text DEFAULT 'calm'::text NOT NULL,
    music_reason text DEFAULT ''::text NOT NULL,
    poster_style text DEFAULT 'editorial'::text NOT NULL,
    poster_mode text DEFAULT 'single'::text NOT NULL,
    music_asset_id uuid,
    job_action text,
    job_token uuid,
    job_attempts integer DEFAULT 0 NOT NULL,
    progress text DEFAULT ''::text NOT NULL,
    publish_locked boolean DEFAULT false NOT NULL,
    poster_options jsonb DEFAULT '{}'::jsonb NOT NULL,
    promotion_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    promotion_dirty boolean DEFAULT false NOT NULL,
    cover_options jsonb DEFAULT '{}'::jsonb NOT NULL,
    cover_candidates jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT video_project_cover_segment_check CHECK (((cover_segment >= 0) AND (cover_segment <= 11))),
    CONSTRAINT video_project_duration_seconds_check CHECK (((duration_seconds >= 15) AND (duration_seconds <= 60))),
    CONSTRAINT video_project_output_format_check CHECK ((output_format = ANY (ARRAY['vertical'::text, 'landscape'::text]))),
    CONSTRAINT video_project_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'planned'::text, 'rendering'::text, 'done'::text, 'failed'::text])))
);

COMMENT ON TABLE public.video_project IS '真实视频/照片 → AI 分镜字幕 → ffmpeg 竖屏成片';

COMMENT ON COLUMN public.video_project.output_format IS 'vertical=TikTok/Reels/Shorts，landscape=YouTube 横版';

COMMENT ON COLUMN public.video_project.music_mood IS '只推荐平台授权曲库的检索方向，不把来源不明音乐压入成片';

CREATE FUNCTION public.claim_motion_poster_job() RETURNS SETOF public.video_project
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.video_project v set job_token = gen_random_uuid(),
    job_attempts = job_attempts + 1, updated_at = now()
  where v.id = (
    select id from public.video_project
    where status = 'rendering' and job_action in ('generate', 'render', 'cover')
      and (job_token is null or updated_at < now() - interval '5 minutes')
    order by updated_at for update skip locked limit 1
  ) returning v.*;
$$;

CREATE FUNCTION public.claim_motion_poster_job(p_tenant uuid) RETURNS SETOF public.video_project
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
 update public.video_project v set job_token=gen_random_uuid(),job_attempts=job_attempts+1,updated_at=now()
 where v.tenant_id=p_tenant and v.id=(select q.id from public.video_project q
  where q.tenant_id=p_tenant and q.status='rendering' and q.job_action in ('generate','render','cover')
   and (q.job_token is null or q.updated_at<now()-interval '5 minutes')
  order by q.updated_at for update skip locked limit 1)
 returning v.*;
$$;

CREATE FUNCTION public.content_workflow_overview(p_tenant_id uuid) RETURNS TABLE(content_id uuid, workflow_status text, task_total bigint, task_published bigint, task_scheduled bigint, task_open bigint, task_failed bigint, task_skipped bigint, next_scheduled_at timestamp with time zone)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  with task_stats as (
    select
      pt.content_id,
      count(*) as task_total,
      count(*) filter (where pt.status = 'published') as task_published,
      count(*) filter (
        where pt.status in ('pending', 'ready') and pt.scheduled_at is not null
      ) as task_scheduled,
      count(*) filter (
        where pt.status in ('pending', 'ready') and pt.scheduled_at is null
      ) as task_open,
      count(*) filter (where pt.status = 'failed') as task_failed,
      count(*) filter (where pt.status = 'skipped') as task_skipped,
      min(pt.scheduled_at) filter (
        where pt.status in ('pending', 'ready') and pt.scheduled_at is not null
      ) as next_scheduled_at
    from public.publish_task pt
    where pt.tenant_id = p_tenant_id
    group by pt.content_id
  ), render_stats as (
    select
      cr.content_id,
      count(*) filter (where cr.status = 'failed') as render_failed
    from public.content_render cr
    where cr.tenant_id = p_tenant_id
    group by cr.content_id
  )
  select
    ci.id as content_id,
    case
      when ci.status = 'archived' then 'archived'
      when ci.status = 'rendering' or ci.generation_status in ('queued', 'running') then 'generating'
      when ci.generation_status in ('partial', 'failed') then 'failed'
      when coalesce(rs.render_failed, 0) > 0 then 'failed'
      when coalesce(ts.task_failed, 0) > 0 then 'failed'
      when coalesce(ts.task_total, 0) > 0
        and coalesce(ts.task_published, 0) > 0
        and coalesce(ts.task_published, 0) + coalesce(ts.task_skipped, 0) = ts.task_total
        then 'published'
      when coalesce(ts.task_published, 0) > 0 then 'partial'
      when coalesce(ts.task_scheduled, 0) > 0 then 'scheduled'
      when coalesce(ts.task_total, 0) > 0
        and coalesce(ts.task_skipped, 0) = ts.task_total then 'skipped'
      when coalesce(ts.task_total, 0) > 0 then 'ready'
      when ci.status = 'published' then 'published'
      when ci.status = 'draft' then 'draft'
      else 'ready'
    end as workflow_status,
    coalesce(ts.task_total, 0),
    coalesce(ts.task_published, 0),
    coalesce(ts.task_scheduled, 0),
    coalesce(ts.task_open, 0),
    coalesce(ts.task_failed, 0),
    coalesce(ts.task_skipped, 0),
    ts.next_scheduled_at
  from public.content_item ci
  left join task_stats ts on ts.content_id = ci.id
  left join render_stats rs on rs.content_id = ci.id
  where ci.tenant_id = p_tenant_id;
$$;

COMMENT ON FUNCTION public.content_workflow_overview(p_tenant_id uuid) IS '按租户汇总内容的互斥制作/发布状态，供内容总账筛选与计数';

CREATE FUNCTION public.current_tenant_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select tenant_id from public.membership
  where user_id = (select auth.uid()) and status = 'active';
$$;

CREATE FUNCTION public.db_size_bytes() RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select pg_database_size(current_database());
$$;

CREATE FUNCTION public.delete_unsubmitted_image_content(p_tenant uuid, p_content uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c public.content_item; keys jsonb;
begin
  select * into c from public.content_item where tenant_id = p_tenant and id = p_content for update;
  if c.id is null or c.gen_mode = 'video' then raise exception '图文内容不存在'; end if;
  select coalesce(jsonb_agg(distinct k), '[]'::jsonb) into keys from (
    select unnest(image_keys) k from public.content_render where tenant_id = p_tenant and content_id = p_content
    union all select cover_key from public.content_render where tenant_id = p_tenant and content_id = p_content
    union all select image_key from public.content_page where tenant_id = p_tenant and content_id = p_content
  ) all_keys where k like 'tenant/' || p_tenant::text || '/render/' || p_content::text || '/%';
  -- 删除触发器在锁内核对交付和生成状态；失败时文件列表也不能交给调用方。
  delete from public.content_item where tenant_id = p_tenant and id = p_content;
  return keys;
end;
$$;

CREATE FUNCTION public.edit_unsubmitted_image_caption(p_tenant uuid, p_task uuid, p_caption text, p_hashtags text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare t public.publish_task; c public.content_item; n integer;
begin
  select * into t from public.publish_task where tenant_id = p_tenant and id = p_task;
  if t.id is null then raise exception '任务不存在'; end if;
  select * into c from public.content_item where tenant_id = p_tenant and id = t.content_id for update;
  select * into t from public.publish_task where tenant_id = p_tenant and id = p_task for update;
  if c.id is null or c.gen_mode = 'video' or c.status = 'published' or t.postiz_post_id is not null or t.postiz_status is not null or t.published_at is not null or nullif(t.published_url,'') is not null or t.closed_at is not null or t.status not in ('pending','ready') then
    raise exception '任务已提交或状态变化，不能修改正文';
  end if;
  if length(trim(coalesce(p_caption,''))) = 0 or length(p_caption) > 10000 or cardinality(p_hashtags) > 20 then raise exception '正文或标签无效'; end if;
  perform set_config('content_workbench.edit_unsubmitted_caption','on',true);
  update public.content_render set caption = p_caption, hashtags = p_hashtags
    where tenant_id = p_tenant and content_id = t.content_id and account_id = t.account_id and status = 'done';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '未找到唯一已完成的账号成品'; end if;
  perform set_config('content_workbench.edit_unsubmitted_caption','off',true);
end; $$;

CREATE FUNCTION public.ensure_operation_day(p_tenant uuid, p_user uuid, p_day date, p_instructions text, p_items jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_day uuid;
begin
 insert into operation_day(tenant_id,plan_date,instructions,created_by) values(p_tenant,p_day,p_instructions,p_user)
 on conflict(tenant_id,plan_date) do nothing returning id into v_day;
 if v_day is null then
  select id into v_day from operation_day where tenant_id=p_tenant and plan_date=p_day;
  return v_day;
 end if;
 insert into operation_plan_item(tenant_id,plan_id,platform,ordinal,language,destination,topic,note,goal,planned_at)
 select p_tenant,v_day,x.platform,x.ordinal,x.language,x.destination,x.topic,x.note,x.goal,x.planned_at
 from jsonb_to_recordset(p_items) as x(platform text,ordinal integer,language text,destination text,topic text,note text,goal text,planned_at timestamptz);
 return v_day;
end $$;

CREATE FUNCTION public.guard_content_delivery() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare t uuid; c uuid;
begin
  if tg_table_name = 'content_item' then
    if old.gen_mode = 'video' then return old; end if;
    if old.status = 'published' or exists(select 1 from public.publish_task
      where tenant_id = old.tenant_id and content_id = old.id
        and (postiz_post_id is not null or postiz_status is not null or status = 'published'
          or published_at is not null or nullif(published_url, '') is not null)) then
      raise exception '已有平台提交或交付记录，不能删除，请移出工作台';
    end if;
    if exists(select 1 from public.content_page where tenant_id = old.tenant_id and content_id = old.id
      and status in ('queued','running','compositing')) or exists(select 1 from public.content_render
      where tenant_id = old.tenant_id and content_id = old.id and status = 'rendering') then
      raise exception '内容正在生成，请完成后再删除';
    end if;
    return old;
  end if;
  t := new.tenant_id; c := new.content_id;
  perform id from public.content_item where tenant_id = t and id = c for update;
  if not found then raise exception '内容不存在'; end if;
  if tg_table_name = 'content_page' then
    if exists(select 1 from public.publish_task where tenant_id = t and content_id = c)
      or exists(select 1 from public.content_item where tenant_id = t and id = c and status = 'published') then
      raise exception '页面已进入发布任务，请先删除尚未提交的任务或新建内容';
    end if;
    if tg_op = 'UPDATE' and old.status in ('queued','running','compositing')
      and (new.status in ('draft','queued') or
        (new.title, new.subtitle, new.bullets, new.prompt, new.brand_layout, new.background_material_id, new.background_mode)
        is distinct from (old.title, old.subtitle, old.bullets, old.prompt, old.brand_layout, old.background_material_id, old.background_mode)) then
      raise exception '页面正在生成，不能修改或重复排队';
    end if;
  elsif tg_table_name = 'content_render' then
    if exists(select 1 from public.content_item where tenant_id = t and id = c and gen_mode <> 'video')
      and (exists(select 1 from public.publish_task where tenant_id = t and content_id = c and account_id = new.account_id)
        or exists(select 1 from public.content_item where tenant_id = t and id = c and status = 'published'))
      and not (tg_op = 'UPDATE' and coalesce(current_setting('content_workbench.edit_unsubmitted_caption', true),'') = 'on'
        and (to_jsonb(new) - 'caption' - 'hashtags') = (to_jsonb(old) - 'caption' - 'hashtags')) then
      raise exception '账号图文已进入发布任务，不能覆盖正文或图片；请先删除尚未提交的任务';
    end if;
    if tg_op = 'UPDATE' and (new.image_keys, new.cover_key, new.status, new.language, new.spec_id)
      is distinct from (old.image_keys, old.cover_key, old.status, old.language, old.spec_id)
      and exists(select 1 from public.publish_task where tenant_id = t and content_id = c and account_id = new.account_id) then
      raise exception '图片已进入发布任务，不能重渲染覆盖，请先删除尚未提交的任务';
    end if;
    if exists(select 1 from public.publish_task where tenant_id = t and content_id = c and account_id = new.account_id
      and (postiz_post_id is not null or postiz_status is not null or status = 'published'
        or published_at is not null or nullif(published_url, '') is not null)) then
      raise exception '账号成品已提交平台，不能覆盖';
    end if;
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.handle_new_auth_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.app_user (id, email, name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email,'@',1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

CREATE FUNCTION public.is_tenant_admin(t uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.membership
    where user_id = (select auth.uid())
      and tenant_id = t
      and role = 'admin'
      and status = 'active'
  );
$$;

CREATE FUNCTION public.manage_unsubmitted_video(p_tenant uuid, p_content uuid, p_action text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v public.video_project; c public.content_item; object_keys jsonb;
begin
  if p_action not in ('withdraw', 'delete') then raise exception '未知操作'; end if;
  select * into v from public.video_project where tenant_id = p_tenant and content_id = p_content for update;
  if v.id is null then raise exception '视频不存在'; end if;
  select * into c from public.content_item where tenant_id = p_tenant and id = p_content for update;
  if c.id is null then raise exception '内容不存在'; end if;
  if v.status = 'rendering' then raise exception '视频正在生成，请完成后再操作'; end if;
  perform id from public.publish_task where tenant_id = p_tenant and content_id = p_content for update;
  if c.status = 'published' or exists (
    select 1 from public.publish_task where tenant_id = p_tenant and content_id = p_content
      and (postiz_post_id is not null or postiz_status is not null or status = 'published'
        or published_at is not null or nullif(published_url, '') is not null)
  ) then
    raise exception '此视频已有平台提交或发布记录，不能直接撤回或删除。请先在 Postiz 核对；已发布内容请保留记录。';
  end if;
  if p_action = 'withdraw' then
    delete from public.publish_task where tenant_id = p_tenant and content_id = p_content;
    delete from public.content_render where tenant_id = p_tenant and content_id = p_content and engine = 'video';
    update public.video_project set publish_locked = false, updated_at = now() where tenant_id = p_tenant and id = v.id;
    update public.content_item set account_ids = '{}', status = case when v.status = 'done' then 'ready' else 'draft' end,
      updated_at = now() where tenant_id = p_tenant and id = p_content;
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(distinct k), '[]'::jsonb) into object_keys from (
    select v.output_key as k union all select v.cover_key
    union all select unnest(image_keys) from public.content_render where tenant_id = p_tenant and content_id = p_content
    union all select cover_key from public.content_render where tenant_id = p_tenant and content_id = p_content
  ) keys where k is not null and k like 'tenant/' || p_tenant::text || '/render/' || p_content::text || '/%';
  -- 先原子删除记录，再让服务端清理仅属于该内容的成片；原始素材永远不在此列。
  delete from public.content_item where tenant_id = p_tenant and id = p_content;
  return object_keys;
end;
$$;

CREATE FUNCTION public.pick_materials(p_tenant uuid, p_orientation text DEFAULT NULL::text, p_need_zone text DEFAULT NULL::text, p_need_text boolean DEFAULT false, p_region text DEFAULT NULL::text, p_season text DEFAULT NULL::text, p_subject text[] DEFAULT NULL::text[], p_exclude uuid[] DEFAULT '{}'::uuid[], p_reuse_days integer DEFAULT 30, p_limit integer DEFAULT 20) RETURNS TABLE(id uuid, title text, storage_key text, score numeric, ai_orientation text, ai_clear_zones text[], ai_quality smallint, used_count integer, picked_count integer, rejected_count integer)
    LANGUAGE sql STABLE
    AS $$
  select
    m.id, m.title, m.storage_key,
    (
      coalesce(m.ai_quality, 3) * 10
      + case when p_orientation is null or m.ai_orientation = p_orientation then 30 else 0 end
      + case when p_need_zone is null or p_need_zone = any(m.ai_clear_zones) then 25 else 0 end
      + case when not p_need_text or coalesce(m.ai_text_safe, false) then 15 else 0 end
      + case when p_region  is null or m.region = p_region then 10 else 0 end
      + case when p_season  is null or m.season in (p_season, '全季') then 8 else 0 end
      + case when p_subject is null or m.subject && p_subject then 12 else 0 end

      -- 反馈：被人换掉过的重罚，被选中过的略奖。
      -- 不对称是有意的 —— 人否掉一次的信息量远大于机器选中一次
      - least(coalesce(m.rejected_count, 0), 5) * 14
      + least(coalesce(m.picked_count, 0), 5) * 3

      -- 近期用过的降权，避免同一张图反复出现
      - case
          when m.last_used_at is null then 0
          when m.last_used_at > now() - make_interval(days => p_reuse_days) then 40
          else 0
        end
      - least(coalesce(m.used_count, 0), 10) * 2
    )::numeric as score,
    m.ai_orientation, m.ai_clear_zones, m.ai_quality,
    m.used_count, m.picked_count, m.rejected_count
  from public.asset_material m
  where m.tenant_id = p_tenant
    and m.usable
    and coalesce(m.ai_is_travel_asset, true)
    and not (m.id = any(p_exclude))
  order by score desc, m.created_at desc
  limit p_limit;
$$;

CREATE FUNCTION public.pick_materials(p_tenant uuid, p_orientation text DEFAULT NULL::text, p_need_zone text DEFAULT NULL::text, p_need_text boolean DEFAULT false, p_region text DEFAULT NULL::text, p_season text DEFAULT NULL::text, p_subject text[] DEFAULT NULL::text[], p_exclude uuid[] DEFAULT '{}'::uuid[], p_reuse_days integer DEFAULT 30, p_limit integer DEFAULT 20, p_require_region boolean DEFAULT false, p_require_season boolean DEFAULT false) RETURNS TABLE(id uuid, title text, storage_key text, score numeric, ai_orientation text, ai_clear_zones text[], ai_quality smallint, used_count integer, picked_count integer, rejected_count integer)
    LANGUAGE sql STABLE
    AS $$
  select
    m.id, m.title, m.storage_key,
    (
      coalesce(m.ai_quality, 3) * 10
      + case when p_orientation is null or m.ai_orientation = p_orientation then 30 else 0 end
      + case when p_need_zone is null or p_need_zone = any(m.ai_clear_zones) then 25 else 0 end
      + case when not p_need_text or coalesce(m.ai_text_safe, false) then 15 else 0 end
      + case when p_region  is null or m.region = p_region then 10 else 0 end
      + case when p_season  is null or m.season in (p_season, '全季') then 8 else 0 end
      + case when p_subject is null or m.subject && p_subject then 12 else 0 end

      -- 反馈：被人换掉过的重罚，被选中过的略奖。
      -- 不对称是有意的 —— 人否掉一次的信息量远大于机器选中一次
      - least(coalesce(m.rejected_count, 0), 5) * 14
      + least(coalesce(m.picked_count, 0), 5) * 3

      - case
          when m.last_used_at is null then 0
          when m.last_used_at > now() - make_interval(days => p_reuse_days) then 40
          else 0
        end
      - least(coalesce(m.used_count, 0), 10) * 2
    )::numeric as score,
    m.ai_orientation, m.ai_clear_zones, m.ai_quality,
    m.used_count, m.picked_count, m.rejected_count
  from public.asset_material m
  where m.tenant_id = p_tenant
    and m.usable
    and coalesce(m.ai_is_travel_asset, true)
    and not (m.id = any(p_exclude))
    -- 地点错了比没图更糟，所以这里是 and 不是加分
    and (not p_require_region or p_region is null or m.region = p_region)
    -- 「全季」的图任何季节都成立，不该被季节过滤挡掉
    and (not p_require_season or p_season is null
         or m.season is null or m.season in (p_season, '全季'))
  order by score desc, m.created_at desc
  limit p_limit;
$$;

CREATE FUNCTION public.pick_materials(p_tenant uuid, p_orientation text DEFAULT NULL::text, p_need_zone text DEFAULT NULL::text, p_need_text boolean DEFAULT false, p_region text DEFAULT NULL::text, p_season text DEFAULT NULL::text, p_subject text[] DEFAULT NULL::text[], p_exclude uuid[] DEFAULT '{}'::uuid[], p_reuse_days integer DEFAULT 30, p_limit integer DEFAULT 20, p_require_region boolean DEFAULT false, p_require_season boolean DEFAULT false, p_need_ratio text DEFAULT NULL::text, p_require_ratio boolean DEFAULT false) RETURNS TABLE(id uuid, title text, storage_key text, score numeric, ai_orientation text, ai_clear_zones text[], ai_quality smallint, used_count integer, picked_count integer, rejected_count integer, ai_fit_ratios text[], ai_crop_focus jsonb)
    LANGUAGE sql STABLE
    AS $$
  select
    m.id, m.title, m.storage_key,
    (
      coalesce(m.ai_quality, 3) * 10
      -- 能适配目标比例，比原图形状本身重要得多：
      -- 一张横图只要构图允许，裁成竖版照样能当封面
      + case
          when p_need_ratio is null then 0
          when p_need_ratio = any(m.ai_fit_ratios) then 34
          else 0
        end
      + case when p_orientation is null or m.ai_orientation = p_orientation then 12 else 0 end
      + case when p_need_zone is null or p_need_zone = any(m.ai_clear_zones) then 25 else 0 end
      + case when not p_need_text or coalesce(m.ai_text_safe, false) then 15 else 0 end
      + case when p_region  is null or m.region = p_region then 10 else 0 end
      + case when p_season  is null or m.season in (p_season, '全季') then 8 else 0 end
      + case when p_subject is null or m.subject && p_subject then 12 else 0 end

      - least(coalesce(m.rejected_count, 0), 5) * 14
      + least(coalesce(m.picked_count, 0), 5) * 3

      - case
          when m.last_used_at is null then 0
          when m.last_used_at > now() - make_interval(days => p_reuse_days) then 40
          else 0
        end
      - least(coalesce(m.used_count, 0), 10) * 2
    )::numeric as score,
    m.ai_orientation, m.ai_clear_zones, m.ai_quality,
    m.used_count, m.picked_count, m.rejected_count,
    m.ai_fit_ratios, m.ai_crop_focus
  from public.asset_material m
  where m.tenant_id = p_tenant
    and m.usable
    and coalesce(m.ai_is_travel_asset, true)
    and not (m.id = any(p_exclude))
    and (not p_require_region or p_region is null or m.region = p_region)
    and (not p_require_season or p_season is null
         or m.season is null or m.season in (p_season, '全季'))
    -- 还没打过比例标的（空数组）不该被硬过滤挡掉
    and (not p_require_ratio or p_need_ratio is null
         or m.ai_fit_ratios = '{}' or p_need_ratio = any(m.ai_fit_ratios))
  order by score desc, m.created_at desc
  limit p_limit;
$$;

CREATE FUNCTION public.pick_materials(p_tenant uuid, p_orientation text DEFAULT NULL::text, p_need_zone text DEFAULT NULL::text, p_need_text boolean DEFAULT false, p_region text DEFAULT NULL::text, p_season text DEFAULT NULL::text, p_subject text[] DEFAULT NULL::text[], p_exclude uuid[] DEFAULT '{}'::uuid[], p_reuse_days integer DEFAULT 30, p_limit integer DEFAULT 20, p_require_region boolean DEFAULT false, p_require_season boolean DEFAULT false, p_need_ratio text DEFAULT NULL::text, p_require_ratio boolean DEFAULT false, p_min_appeal integer DEFAULT 3) RETURNS TABLE(id uuid, title text, storage_key text, score numeric, ai_orientation text, ai_clear_zones text[], ai_quality smallint, used_count integer, picked_count integer, rejected_count integer, ai_fit_ratios text[], ai_crop_focus jsonb)
    LANGUAGE sql STABLE
    AS $$
  select
    m.id, m.title, m.storage_key,
    (
      coalesce(m.ai_quality, 3) * 10
      -- 观感权重给得比技术质量高：技术合格是底线，好看才是选它的理由
      + coalesce(m.ai_appeal, 3) * 16
      + case
          when p_need_ratio is null then 0
          when p_need_ratio = any(m.ai_fit_ratios) then 34
          else 0
        end
      + case when p_orientation is null or m.ai_orientation = p_orientation then 12 else 0 end
      + case when p_need_zone is null or p_need_zone = any(m.ai_clear_zones) then 25 else 0 end
      + case when not p_need_text or coalesce(m.ai_text_safe, false) then 15 else 0 end
      + case when p_region  is null or m.region = p_region then 10 else 0 end
      + case when p_season  is null or m.season in (p_season, '全季') then 8 else 0 end
      + case when p_subject is null or m.subject && p_subject then 12 else 0 end

      - least(coalesce(m.rejected_count, 0), 5) * 14
      + least(coalesce(m.picked_count, 0), 5) * 3

      - case
          when m.last_used_at is null then 0
          when m.last_used_at > now() - make_interval(days => p_reuse_days) then 40
          else 0
        end
      - least(coalesce(m.used_count, 0), 10) * 2
    )::numeric as score,
    m.ai_orientation, m.ai_clear_zones, m.ai_quality,
    m.used_count, m.picked_count, m.rejected_count,
    m.ai_fit_ratios, m.ai_crop_focus
  from public.asset_material m
  where m.tenant_id = p_tenant
    and m.usable
    and coalesce(m.ai_is_travel_asset, true)
    -- 没评分的按 3 分放行；评了分且低于门槛的直接出局
    and coalesce(m.ai_appeal, 3) >= p_min_appeal
    and not (m.id = any(p_exclude))
    and (not p_require_region or p_region is null or m.region = p_region)
    and (not p_require_season or p_season is null
         or m.season is null or m.season in (p_season, '全季'))
    and (not p_require_ratio or p_need_ratio is null
         or m.ai_fit_ratios = '{}' or p_need_ratio = any(m.ai_fit_ratios))
  order by score desc, m.created_at desc
  limit p_limit;
$$;

CREATE FUNCTION public.prepare_image_publication(p_tenant uuid, p_content uuid, p_user uuid, p_scheduled timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare c public.content_item; a public.social_account; r public.content_render; keys text[]; n integer := 0; lang text; platform text;
begin
  select * into c from public.content_item where tenant_id = p_tenant and id = p_content for update;
  if c.id is null or c.gen_mode = 'video' then raise exception '图文内容不存在'; end if;
  for a in select * from public.social_account where tenant_id = p_tenant and enabled
    and (cardinality(c.account_ids) = 0 or id = any(c.account_ids)) order by sort_order
  loop
    -- 重复请求只返回已有任务，连已审核的正文也不能重置为母稿。
    if exists(select 1 from public.publish_task where tenant_id = p_tenant and content_id = p_content and account_id = a.id) then continue; end if;
    lang := case when c.gen_mode in ('aigc','manual') then coalesce(nullif(c.source_language,''),a.language) else a.language end;
    select ps.platform into platform from public.platform_spec ps where ps.id = a.spec_id;
    if c.gen_mode in ('aigc','manual') and (not exists(select 1 from public.app_language where code = lang and enabled)
      or (a.language is distinct from lang and (platform = 'xiaohongshu' or lang not in ('zh-TW', 'en')))) then
      raise exception '账号不支持本次成品语言';
    end if;
    select * into r from public.content_render where tenant_id = p_tenant and content_id = p_content
      and account_id = a.id and language = lang;
    if r.id is null or nullif(trim(r.caption), '') is null then raise exception '请先为所有目标账号生成并审核正文'; end if;
    if c.gen_mode = 'aigc' then
      if a.spec_id is distinct from c.aigc_spec_id then
        raise exception '账号版面或语言与成品不一致';
      end if;
      select array_agg(image_key order by page_no) into keys from public.content_page
        where tenant_id = p_tenant and content_id = p_content;
      if coalesce(cardinality(keys), 0) <> c.aigc_page_count or exists(select 1 from public.content_page
        where tenant_id = p_tenant and content_id = p_content and (status <> 'done' or image_key is null or page_no > c.aigc_page_count)) then
        raise exception '还有页面未完成，不能建立发布任务';
      end if;
      update public.content_render set image_keys = keys, cover_key = keys[1], status = 'done', engine = 'aigc', spec_id = a.spec_id,
        rendered_at = now() where tenant_id = p_tenant and id = r.id;
    elsif r.status <> 'done' or coalesce(cardinality(r.image_keys), 0) = 0 then
      raise exception '账号图片未完成，不能建立发布任务';
    end if;
    if lang ~* '^en(-|$)' and (r.caption ~ '[一-龥]' or array_to_string(r.hashtags, '') ~ '[一-龥]') then
      raise exception '英文正文或标签仍含中文，请修正后继续';
    end if;
    insert into public.publish_task(tenant_id, content_id, account_id, scheduled_at, created_by)
      values(p_tenant, p_content, a.id, p_scheduled, p_user);
    n := n + 1;
  end loop;
  return n;
end;
$_$;

CREATE FUNCTION public.publish_motion_poster(p_tenant uuid, p_project uuid, p_renders jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v public.video_project; r jsonb;
begin
  select * into v from public.video_project where tenant_id = p_tenant and id = p_project for update;
  if v.id is null or v.status <> 'done' or v.content_id is null then raise exception '成片尚未完成'; end if;
  if v.publish_locked then return; end if;
  for r in select * from jsonb_array_elements(p_renders) loop
    if not exists(select 1 from public.social_account where tenant_id = p_tenant and id = (r->>'account_id')::uuid) then
      raise exception '账号不存在';
    end if;
    insert into public.content_render(tenant_id, content_id, account_id, spec_id, language, engine, status, image_keys, cover_key, caption, hashtags, rendered_at)
      values(p_tenant, v.content_id, (r->>'account_id')::uuid, (r->>'spec_id')::uuid, v.language, 'video', 'done', array[v.output_key], v.cover_key,
        r->>'caption', array(select jsonb_array_elements_text(r->'hashtags')), now())
      on conflict(content_id, account_id, language) do update set image_keys = excluded.image_keys, cover_key = excluded.cover_key,
        caption = excluded.caption, hashtags = excluded.hashtags, engine = 'video', status = 'done', rendered_at = now();
    insert into public.publish_task(tenant_id, content_id, account_id, created_by)
      values(p_tenant, v.content_id, (r->>'account_id')::uuid, v.created_by) on conflict(content_id, account_id) do nothing;
  end loop;
  update public.content_item set account_ids = array(select (x->>'account_id')::uuid from jsonb_array_elements(p_renders) x), updated_at = now()
    where tenant_id = p_tenant and id = v.content_id;
  update public.video_project set publish_locked = true, updated_at = now() where tenant_id = p_tenant and id = v.id;
end;
$$;

CREATE FUNCTION public.request_native_publication_sync(p_tenant uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
 insert into public.native_publication_snapshot(tenant_id,requested_at) values(p_tenant,now())
 on conflict(tenant_id) do update set requested_at=excluded.requested_at where native_publication_snapshot.tenant_id=p_tenant;
$$;

CREATE FUNCTION public.save_manual_content(p_tenant uuid, p_user uuid, p_id uuid, p_title text, p_caption text, p_accounts uuid[], p_keys text[]) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
select public.save_manual_content(p_tenant,p_user,p_id,p_title,p_caption,p_accounts,p_keys,null);
$$;

CREATE FUNCTION public.save_manual_content(p_tenant uuid, p_user uuid, p_id uuid, p_title text, p_caption text, p_accounts uuid[], p_keys text[], p_language text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c content_item; a social_account;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into c from content_item where tenant_id=p_tenant and id=p_id for update;
  if exists(select 1 from content_item where id=p_id and tenant_id<>p_tenant) then raise exception '内容不存在'; end if;
  if c.id is not null and c.gen_mode<>'manual' then raise exception '请选择手动图文'; end if;
  if exists(select 1 from publish_task where tenant_id=p_tenant and content_id=p_id) or c.status='published' then raise exception '已建立发布任务，请在发布中心处理或新建内容'; end if;
  if nullif(trim(p_title),'') is null or nullif(trim(p_caption),'') is null or coalesce(cardinality(p_accounts),0)=0 or coalesce(cardinality(p_keys),0) not between 1 and 10 then raise exception '请填写标题、正文、账号及1至10张图片'; end if;
  if exists(select 1 from unnest(p_keys) k where k not like 'tenant/'||p_tenant::text||'/render/'||p_id::text||'/manual/%') then raise exception '图片不属于本内容'; end if;
  if exists(select 1 from unnest(p_accounts) wanted where not exists(select 1 from social_account where tenant_id=p_tenant and id=wanted and enabled)) then raise exception '账号不可用'; end if;
  if p_language is not null and not exists(select 1 from app_language where code=p_language and enabled) then raise exception '内容语言不可用'; end if;
  if p_language='en' and p_caption ~ '[一-龥]' then raise exception '英文正文仍含中文，请核对内容语言'; end if;
  if p_language is not null and exists(select 1 from social_account account_row join platform_spec s on s.id=account_row.spec_id where account_row.tenant_id=p_tenant and account_row.id=any(p_accounts) and account_row.language is distinct from p_language and (s.platform='xiaohongshu' or p_language not in ('zh-TW','en'))) then raise exception '部分账号不支持所选内容语言'; end if;
  insert into content_item(id,tenant_id,created_by,title,gen_mode,topic_type,master_caption,account_ids,status,source_language)
    values(p_id,p_tenant,p_user,p_title,'manual','manual',p_caption,p_accounts,'ready',coalesce(p_language,''))
    on conflict(id) do update set title=p_title,master_caption=p_caption,account_ids=p_accounts,source_language=coalesce(p_language,''),status='ready',updated_at=now();
  delete from content_render where tenant_id=p_tenant and content_id=p_id;
  for a in select * from social_account where tenant_id=p_tenant and id=any(p_accounts) loop
    insert into content_render(tenant_id,content_id,account_id,spec_id,language,image_keys,cover_key,caption,hashtags,engine,status,rendered_at)
      values(p_tenant,p_id,a.id,a.spec_id,coalesce(p_language,a.language),p_keys,p_keys[1],p_caption,'{}','manual','done',now());
  end loop;
  return p_id;
end $$;

CREATE FUNCTION public.save_native_publication_snapshot(p_tenant uuid, p_started timestamp with time zone, p_channels jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
 if p_tenant is null or p_started is null or p_channels is null or jsonb_typeof(p_channels)<>'array' then raise exception 'invalid snapshot'; end if;
 insert into public.native_publication_snapshot(tenant_id,channels,attempted_at) values(p_tenant,p_channels,p_started)
 on conflict(tenant_id) do update set channels=excluded.channels,attempted_at=excluded.attempted_at
 where native_publication_snapshot.tenant_id=p_tenant and (native_publication_snapshot.attempted_at is null or native_publication_snapshot.attempted_at<=p_started);
 return found;
end; $$;

CREATE FUNCTION public.save_publication_snapshot(p_tenant uuid, p_started timestamp with time zone, p_posts jsonb, p_error text, p_channels jsonb DEFAULT NULL::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_tenant is null or p_started is null then raise exception 'missing snapshot scope'; end if;
  if p_error is null and (p_posts is null or jsonb_typeof(p_posts)<>'array' or (p_channels is not null and jsonb_typeof(p_channels)<>'array')) then raise exception 'invalid snapshot'; end if;
  insert into public.publication_snapshot(tenant_id,posts,channels,synced_at,attempted_at,error)
  values(p_tenant,case when p_error is null then p_posts else '[]'::jsonb end,case when p_error is null then coalesce(p_channels,'[]'::jsonb) else '[]'::jsonb end,case when p_error is null then now() end,p_started,p_error)
  on conflict(tenant_id) do update set
    posts=case when p_error is null then excluded.posts else publication_snapshot.posts end,
    channels=case when p_error is null and p_channels is not null then excluded.channels else publication_snapshot.channels end,
    synced_at=case when p_error is null then excluded.synced_at else publication_snapshot.synced_at end,
    attempted_at=excluded.attempted_at,error=excluded.error
  where publication_snapshot.tenant_id=p_tenant and publication_snapshot.attempted_at<=p_started;
  return found;
end; $$;

CREATE FUNCTION public.seed_workspace(p_tenant uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not exists (select 1 from public.tenant where id = p_tenant) then
    raise exception 'workspace % does not exist', p_tenant;
  end if;

  insert into public.app_setting
    (tenant_id, category, key, label, description, value_type, options, is_secret, required, needs_restart, sort_order, value)
  select p_tenant, v.category, v.key, v.label, v.description, v.value_type, v.options, v.is_secret, v.required, v.needs_restart, v.sort_order, v.value
  from (values
    ('ai', 'ai_base_url', 'API 地址', '要带 /v1。例：https://dashscope.aliyuncs.com/compatible-mode/v1、https://openrouter.ai/api/v1', 'string', null, false, true, false, 10, null),
    ('ai', 'ai_api_key', 'API 密钥', '对应上面那个地址的密钥。加密存储，填完不再回显', 'string', null, true, true, false, 20, null),
    ('ai', 'image_base_url', '生图 API 地址', '留空则复用上面的 API 地址。实测同一个 OpenAI 兼容节点通常就支持 /images/generations', 'string', null::jsonb, false, false, false, 30, null),
    ('ai', 'image_api_key', '生图 API 密钥', '留空则复用上面的 API 密钥。加密存储，填完不再回显', 'string', null, true, false, false, 40, null),
    ('ai', 'image_model', '生图模型', '例：gpt-image-2 / gpt-image-1.5。留空则用 gpt-image-2', 'string', null::jsonb, false, false, false, 50, 'gpt-image-2'),
    ('ai', 'model_vision', '视觉模型', '要能读图。例：qwen-vl-max、gpt-4o、anthropic/claude-opus-4.5', 'string', null, false, true, false, 50, null),
    ('ai', 'image_quality', '生图清晰度', '透传给模型的 quality 参数。注意：部分中转网关会忽略它', 'select', '["auto", "low", "medium", "high"]'::jsonb, false, false, false, 60, 'high'),
    ('ai', 'model_copy', '文案模型', '纯文本即可。例：qwen-plus、deepseek-chat、gpt-4o-mini', 'string', null, false, true, false, 60, null),
    ('ai', 'ai_json_mode', '结构化输出方式', 'auto=自动探测并降级（推荐）。打标结果异常时可强制指定一种', 'select', '["auto", "json_schema", "json_object", "prompt"]'::jsonb, false, false, false, 70, 'auto'),
    ('ai', 'ai_extra_body', '附加请求参数', '一段 JSON，会原样并入请求体。供应商私有参数用，例如通义关思考链：{"enable_thinking": false}', 'textarea', null::jsonb, false, false, false, 80, null),
    ('ai', 'auto_tag_on_upload', '上传后自动打标', '关闭则需手动触发', 'select', '["true", "false"]'::jsonb, false, true, false, 80, 'true'),
    ('ai', 'pexels_api_key', 'Pexels 素材搜索', '可选。连接后按主题搜索公开视频并保存来源；不影响上传和已有素材。', 'string', null, true, false, false, 95, null),
    ('general', 'content_ratio_traffic', '流量内容占比 %', '排期配比检查用', 'number', null, false, true, false, 10, '70'),
    ('general', 'content_ratio_conversion', '转化内容占比 %', '', 'number', null, false, true, false, 20, '20'),
    ('general', 'content_ratio_brand', '品牌内容占比 %', '', 'number', null, false, true, false, 30, '10'),
    ('general', 'material_reuse_days', '素材复用间隔天数', '同平台内多久不重复用同一张图', 'number', null, false, true, false, 40, '30'),
    ('platform', 'meta_app_id', 'Meta 应用 ID', 'Meta for Developers 应用', 'string', null::jsonb, false, false, false, 10, null),
    ('platform', 'meta_app_secret', 'Meta 应用密钥', '', 'string', null, true, false, false, 20, null),
    ('platform', 'tiktok_client_key', 'TikTok Client Key', '', 'string', null::jsonb, false, false, false, 30, null),
    ('platform', 'tiktok_client_secret', 'TikTok Secret', '', 'string', null, true, false, false, 40, null),
    ('platform', 'postiz_api_url', 'Postiz API 地址', '自托管 Postiz 的 Public API 地址；与应用同机部署时可填内网地址', 'string', null, false, true, false, 50, null),
    ('platform', 'postiz_api_key', 'Postiz API Key', 'Postiz → Settings → Developers → Access；保存后只显示已配置', 'string', null, true, true, false, 60, null),
    ('render', 'render_engine', '渲染引擎', '目前只实现了 satori', 'select', '["satori", "playwright"]'::jsonb, false, true, true, 10, 'satori'),
    ('render', 'render_concurrency', '并发数', '同时渲染的页数。内存 4GB 的机器建议 2，加大需同步提高内存上限', 'number', null, false, true, true, 20, '2'),
    ('render', 'font_family', '默认字体', '需为可商用且可嵌入的字体', 'string', null, false, true, false, 30, 'Noto Sans SC'),
    ('storage', 'storage_provider', '存储方式', null, 'select', '["local", "r2", "s3"]'::jsonb, false, false, false, 1, 'r2'),
    ('storage', 'storage_endpoint', '存储服务地址', '本机对象存储必填。AWS S3 可留空。', 'string', null::jsonb, false, false, false, 3, null),
    ('storage', 'storage_region', '区域', '填服务端配置的区域，例如 us-east-1。', 'string', null::jsonb, false, false, false, 4, 'us-east-1'),
    ('storage', 'r2_account_id', 'R2 账户 ID', 'Cloudflare 控制台 R2 页面右侧可见', 'string', null, false, true, false, 10, null),
    ('storage', 'r2_access_key_id', 'R2 Access Key', 'R2 → 管理 API 令牌 中创建', 'string', null, true, true, false, 20, null),
    ('storage', 'r2_secret_access_key', 'R2 Secret Key', '仅创建时显示一次，请妥善保存', 'string', null, true, true, false, 30, null),
    ('storage', 'r2_bucket_private', '私有桶名', '原始素材，仅签名 URL 可访问', 'string', null, false, true, false, 40, 'assets-private'),
    ('storage', 'r2_bucket_public', '公开桶名', '渲染成品。Meta 抓图需要可公开访问的 URL', 'string', null, false, true, false, 50, 'assets-public'),
    ('storage', 'r2_public_base_url', '公开桶域名', '如 https://cdn.你的域名.com，需在 R2 绑定自定义域名', 'string', null, false, true, false, 60, null)
  ) as v(category, key, label, description, value_type, options, is_secret, required, needs_restart, sort_order, value)
  on conflict (tenant_id, key) do nothing;

  insert into public.ai_profile (tenant_id, purpose, label, hint, sort_order)
  select p_tenant, v.purpose, v.label, v.hint, v.sort_order
  from (values
    ('vision', '素材打标', '必须能读图。这一步 token 消耗最大（占九成以上），但每张图只跑一次，可以选贵一点的换准确率', 10),
    ('copy_draft', '起草文案', '一次产出整套多页文案，要长文组织能力和结构化输出', 20),
    ('copy_caption', '各号正文', '每个号一版，量大。语感比推理重要，可以用便宜快的', 30),
    ('translate', '转译', '不是直译是转译 —— 要按目标市场重写。跨语言能力要求最高', 40),
    ('topic_suggest', '选题建议', '调用少，可以用最强的', 50)
  ) as v(purpose, label, hint, sort_order)
  on conflict (tenant_id, purpose) do nothing;

  insert into public.copy_block (tenant_id, key, label, hint, content, use_for, enabled, sort_order)
  select p_tenant, v.key, v.label, v.hint, '', v.use_for::text[], v.enabled, v.sort_order
  from (values
    ('company', '公司介绍', '你们是谁、做了多久、有什么实打实的积累。写具体的数字和事实，不要形容词', '{}', true, 10),
    ('capability', '核心能力', '你们能做到而同行做不到的事，内容里最有说服力的部分', '{}', true, 20),
    ('audience', '面向的受众', '谁在看这条内容，他们在担心什么', '{}', true, 30),
    ('style', '写作风格', '语气和用词的要求', '{}', true, 40),
    ('taboo', '禁忌', '绝对不能出现的内容。这一段会被强调，只写硬性红线', '{}', true, 50),
    ('brand_claim', '品牌主张（宣传）', '门面封面那句主张，短而有力', '{brand}', true, 110),
    ('brand_pillars', '能力支柱（宣传）', '最想让人记住的 3–4 个优势，一行一条', '{brand}', true, 120),
    ('brand_stats', '硬核数据（宣传）', '用数字说话，一行一个', '{brand}', true, 130)
  ) as v(key, label, hint, use_for, enabled, sort_order)
  on conflict (tenant_id, key) do nothing;

  insert into public.layout_template (tenant_id, name, topic_type, field_schema, spec, color_scheme, page_count, version, enabled)
  select p_tenant, v.name, v.topic_type, v.field_schema, v.spec, v.color_scheme, v.page_count, v.version, v.enabled
  from (values
    ('对比型 · 两种方案对比', 'compare', '[{"key": "kicker", "max": 20, "hint": "封面顶部小字，讲资历或背书", "type": "text", "label": "眉标"}, {"key": "title", "max": 2, "hint": "每行一句，竖版排两行，横版会自动合成一行", "type": "lines", "label": "主标题"}, {"key": "subtitle", "max": 2, "type": "lines", "label": "副标题"}, {"key": "foot", "type": "text", "label": "封面脚注"}, {"key": "intro", "type": "group", "label": "引入页", "fields": [{"key": "idx", "hint": "标题上方的一行小字，写编号或分类，如「区别 01」「坑 02」。不要写完整句子", "type": "text", "label": "编号小标", "placeholder": "先说清楚"}, {"key": "h", "max": 2, "hint": "版面上的大字标题，每行一句。不要把编号重复写进来 —— 编号已经在上面那行了", "type": "lines", "label": "标题"}, {"key": "p", "max": 120, "type": "textarea", "label": "正文"}]}, {"key": "compares", "max": 4, "min": 1, "hint": "每条一页。「产品」写痛点，「定制」写你们怎么解决", "type": "list", "label": "对比条目", "fields": [{"key": "idx", "hint": "标题上方的一行小字，写编号或分类，如「区别 01」「坑 02」。不要写完整句子", "type": "text", "label": "编号小标", "placeholder": "区别 01"}, {"key": "h", "max": 2, "hint": "版面上的大字标题，每行一句。不要把编号重复写进来 —— 编号已经在上面那行了", "type": "lines", "label": "标题"}, {"key": "p", "max": 60, "type": "textarea", "label": "正文"}, {"key": "bad", "max": 40, "type": "textarea", "label": "产品侧", "placeholder": "固定套餐\n人人都一样"}, {"key": "good", "max": 40, "type": "textarea", "label": "定制侧", "placeholder": "按你的需要\n每一步都可调整"}]}, {"key": "stat", "type": "group", "label": "数据页", "fields": [{"key": "title", "max": 2, "type": "lines", "label": "标题", "placeholder": "区别 02\n全程自己负责"}, {"key": "sub", "type": "text", "label": "副标", "placeholder": "不是临时拼凑的团队"}, {"key": "rows", "max": 3, "min": 1, "type": "list", "label": "数据条目", "fields": [{"key": "n", "type": "text", "label": "数字", "placeholder": "73"}, {"key": "unit", "type": "text", "label": "单位", "placeholder": "家"}, {"key": "l", "type": "text", "label": "名称", "placeholder": "服务客户"}, {"key": "s", "type": "text", "label": "说明", "placeholder": "方案可选，高峰期也有保障"}]}]}, {"key": "cta", "hint": "私域转化的落点，写清楚让人怎么找到你", "type": "group", "label": "引导页", "fields": [{"key": "kicker", "type": "text", "label": "小标", "placeholder": "最后"}, {"key": "h", "max": 2, "type": "lines", "label": "标题"}, {"key": "items", "max": 4, "min": 0, "item": "text", "type": "list", "label": "要点"}, {"key": "boxTitle", "type": "text", "label": "引导框标题"}, {"key": "boxSub", "max": 60, "type": "textarea", "label": "引导框正文"}, {"key": "sign", "type": "text", "label": "落款"}]}]'::jsonb, '{"pages": {"square": [{"type": "cover", "variant": "banner"}, {"from": "compares.0", "type": "split"}, {"type": "stat"}, {"from": "compares.1", "type": "split"}, {"type": "cta"}], "vertical": [{"type": "cover", "variant": "banner"}, {"vs": false, "from": "intro", "type": "split"}, {"from": "compares.0", "type": "split"}, {"type": "stat"}, {"from": "compares.1", "type": "split"}, {"from": "compares.2", "type": "split"}, {"type": "cta"}], "fullscreen": [{"type": "cover", "variant": "banner"}, {"type": "cta"}], "horizontal": [{"type": "cover", "variant": "banner"}, {"type": "stat"}, {"type": "cta"}]}}'::jsonb, '{}'::jsonb, 7, 2, true),
    ('避坑型 · 清单', 'pitfall', '[{"key": "kicker", "type": "text", "label": "眉标"}, {"key": "title", "max": 2, "type": "lines", "label": "主标题", "placeholder": "这 5 个坑\n我们替你踩过了"}, {"key": "subtitle", "max": 2, "type": "lines", "label": "副标题"}, {"key": "foot", "type": "text", "label": "封面脚注"}, {"key": "compares", "max": 5, "min": 1, "hint": "每条一页。只填标题和正文即可，不需要对比块", "type": "list", "label": "避坑条目", "fields": [{"key": "idx", "hint": "标题上方的一行小字，写编号或分类，如「区别 01」「坑 02」。不要写完整句子", "type": "text", "label": "编号小标", "placeholder": "坑 01"}, {"key": "h", "max": 2, "hint": "版面上的大字标题，每行一句。不要把编号重复写进来 —— 编号已经在上面那行了", "type": "lines", "label": "标题"}, {"key": "p", "max": 60, "type": "textarea", "label": "正文"}]}, {"key": "cta", "type": "group", "label": "引导页", "fields": [{"key": "kicker", "type": "text", "label": "小标"}, {"key": "h", "max": 2, "type": "lines", "label": "标题"}, {"key": "items", "max": 4, "min": 0, "item": "text", "type": "list", "label": "要点"}, {"key": "boxTitle", "type": "text", "label": "引导框标题"}, {"key": "boxSub", "max": 60, "type": "textarea", "label": "引导框正文"}, {"key": "sign", "type": "text", "label": "落款"}]}]'::jsonb, '{"pages": {"square": [{"type": "cover", "variant": "banner"}, {"vs": false, "from": "compares.0", "type": "split"}, {"vs": false, "from": "compares.1", "type": "split"}, {"vs": false, "from": "compares.2", "type": "split"}, {"type": "cta"}], "vertical": [{"type": "cover", "variant": "banner"}, {"vs": false, "from": "compares.0", "type": "split"}, {"vs": false, "from": "compares.1", "type": "split"}, {"vs": false, "from": "compares.2", "type": "split"}, {"vs": false, "from": "compares.3", "type": "split"}, {"vs": false, "from": "compares.4", "type": "split"}, {"type": "cta"}], "fullscreen": [{"type": "cover", "variant": "banner"}, {"type": "cta"}], "horizontal": [{"type": "cover", "variant": "banner"}, {"vs": false, "from": "compares.0", "type": "split"}, {"type": "cta"}]}}'::jsonb, '{}'::jsonb, 7, 2, true),
    ('整图压字 · 杂志风', 'proof', '[{"key": "kicker", "max": 20, "hint": "封面顶部小字，讲资历或背书", "type": "text", "label": "眉标"}, {"key": "title", "max": 2, "hint": "每行一句，竖版排两行，横版会自动合成一行", "type": "lines", "label": "主标题"}, {"key": "subtitle", "max": 2, "type": "lines", "label": "副标题"}, {"key": "foot", "type": "text", "label": "封面脚注"}, {"key": "intro", "type": "group", "label": "引入页", "fields": [{"key": "idx", "hint": "标题上方的一行小字，写编号或分类，如「区别 01」「坑 02」。不要写完整句子", "type": "text", "label": "编号小标", "placeholder": "先说清楚"}, {"key": "h", "max": 2, "hint": "版面上的大字标题，每行一句。不要把编号重复写进来 —— 编号已经在上面那行了", "type": "lines", "label": "标题"}, {"key": "p", "max": 120, "type": "textarea", "label": "正文"}]}, {"key": "compares", "max": 4, "min": 1, "hint": "每条一页。「产品」写痛点，「定制」写你们怎么解决", "type": "list", "label": "对比条目", "fields": [{"key": "idx", "hint": "标题上方的一行小字，写编号或分类，如「区别 01」「坑 02」。不要写完整句子", "type": "text", "label": "编号小标", "placeholder": "区别 01"}, {"key": "h", "max": 2, "hint": "版面上的大字标题，每行一句。不要把编号重复写进来 —— 编号已经在上面那行了", "type": "lines", "label": "标题"}, {"key": "p", "max": 60, "type": "textarea", "label": "正文"}, {"key": "bad", "max": 40, "type": "textarea", "label": "产品侧", "placeholder": "固定套餐\n人人都一样"}, {"key": "good", "max": 40, "type": "textarea", "label": "定制侧", "placeholder": "按你的需要\n每一步都可调整"}]}, {"key": "stat", "type": "group", "label": "数据页", "fields": [{"key": "title", "max": 2, "type": "lines", "label": "标题", "placeholder": "区别 02\n全程自己负责"}, {"key": "sub", "type": "text", "label": "副标", "placeholder": "不是临时拼凑的团队"}, {"key": "rows", "max": 3, "min": 1, "type": "list", "label": "数据条目", "fields": [{"key": "n", "type": "text", "label": "数字", "placeholder": "73"}, {"key": "unit", "type": "text", "label": "单位", "placeholder": "家"}, {"key": "l", "type": "text", "label": "名称", "placeholder": "服务客户"}, {"key": "s", "type": "text", "label": "说明", "placeholder": "方案可选，高峰期也有保障"}]}]}, {"key": "cta", "hint": "私域转化的落点，写清楚让人怎么找到你", "type": "group", "label": "引导页", "fields": [{"key": "kicker", "type": "text", "label": "小标", "placeholder": "最后"}, {"key": "h", "max": 2, "type": "lines", "label": "标题"}, {"key": "items", "max": 4, "min": 0, "item": "text", "type": "list", "label": "要点"}, {"key": "boxTitle", "type": "text", "label": "引导框标题"}, {"key": "boxSub", "max": 60, "type": "textarea", "label": "引导框正文"}, {"key": "sign", "type": "text", "label": "落款"}]}]'::jsonb, '{"pages": {"square": [{"type": "cover", "variant": "banner"}, {"from": "compares.0", "type": "overlay"}, {"from": "compares.1", "type": "overlay"}, {"type": "cta"}], "vertical": [{"type": "cover", "variant": "banner"}, {"from": "intro", "type": "overlay"}, {"from": "compares.0", "type": "overlay"}, {"from": "compares.1", "type": "overlay"}, {"from": "compares.2", "type": "overlay"}, {"from": "compares.3", "type": "overlay"}, {"type": "cta"}], "fullscreen": [{"type": "cover", "variant": "banner"}, {"type": "cta"}], "horizontal": [{"type": "cover", "variant": "banner"}, {"from": "compares.0", "type": "overlay"}, {"type": "cta"}]}}'::jsonb, '{}'::jsonb, 7, 2, true),
    ('品牌宣传 · 公司门面', 'brand', '[{"key": "kicker", "max": 24, "hint": "封面顶部小字，讲资历或背书", "type": "text", "label": "眉标"}, {"key": "title", "max": 2, "hint": "品牌主张，短而有力，竖版排两行", "type": "lines", "label": "主标题"}, {"key": "subtitle", "max": 3, "hint": "封面底部要点，一行一句", "type": "lines", "label": "封面要点"}, {"key": "foot", "type": "text", "label": "封面脚注"}, {"key": "about", "hint": "一句话说清你们做什么、为谁做", "type": "group", "label": "我们是谁", "fields": [{"key": "idx", "type": "text", "label": "小标", "placeholder": "关于我们"}, {"key": "p", "max": 90, "type": "textarea", "label": "正文"}]}, {"key": "pillars", "max": 4, "min": 2, "hint": "每条一页。写你们最想让人记住的几个优势，如资源整合／深度文化／安全省心／客制化", "type": "list", "label": "能力支柱", "fields": [{"key": "idx", "type": "text", "label": "小标", "placeholder": "资源整合"}, {"key": "p", "max": 90, "type": "textarea", "label": "正文"}]}, {"key": "stat", "hint": "用数字说话，挑最有说服力的三个", "type": "group", "label": "实力数据", "fields": [{"key": "title", "max": 2, "type": "lines", "label": "标题"}, {"key": "sub", "type": "text", "label": "副标"}, {"key": "rows", "max": 3, "min": 1, "type": "list", "label": "数据条目", "fields": [{"key": "n", "type": "text", "label": "数字", "placeholder": "10"}, {"key": "unit", "type": "text", "label": "单位", "placeholder": "年+"}, {"key": "l", "type": "text", "label": "名称"}, {"key": "s", "type": "text", "label": "说明"}]}]}, {"key": "cta", "hint": "让人怎么找到你", "type": "group", "label": "联系页", "fields": [{"key": "kicker", "type": "text", "label": "小标"}, {"key": "h", "max": 2, "type": "lines", "label": "标题"}, {"key": "items", "max": 4, "min": 0, "item": "text", "type": "list", "label": "要点"}, {"key": "boxTitle", "type": "text", "label": "引导框标题"}, {"key": "boxSub", "max": 60, "type": "textarea", "label": "引导框正文"}, {"key": "sign", "type": "text", "label": "落款"}]}]'::jsonb, '{"pages": {"square": [{"type": "cover", "variant": "banner"}, {"from": "about", "type": "overlay"}, {"type": "stat"}, {"from": "pillars.0", "type": "overlay"}, {"type": "cta"}], "vertical": [{"type": "cover", "variant": "banner"}, {"from": "about", "type": "overlay"}, {"type": "stat"}, {"from": "pillars.0", "type": "overlay"}, {"from": "pillars.1", "type": "overlay"}, {"from": "pillars.2", "type": "overlay"}, {"type": "cta"}], "fullscreen": [{"type": "cover", "variant": "banner"}], "horizontal": [{"type": "cover", "variant": "banner"}, {"type": "stat"}, {"type": "cta"}]}}'::jsonb, '{}'::jsonb, 7, 1, true)
  ) as v(name, topic_type, field_schema, spec, color_scheme, page_count, version, enabled)
  where not exists (select 1 from public.layout_template t where t.tenant_id = p_tenant and t.name = v.name);
end
$$;

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;

CREATE FUNCTION public.start_operation_content(p_tenant uuid, p_user uuid, p_item uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_item operation_plan_item%rowtype; v_content uuid; v_mode text; v_title text;
begin
 select * into v_item from operation_plan_item where tenant_id=p_tenant and id=p_item for update;
 if not found then raise exception '计划不存在'; end if;
 if v_item.content_id is not null then return v_item.content_id; end if;
 if length(trim(v_item.topic))=0 then raise exception '请先填写选题'; end if;
 v_mode:=case when v_item.platform in ('youtube','tiktok') then 'video' else 'aigc' end;
 v_title:=trim(v_item.topic);
 insert into content_item(tenant_id,title,brief,gen_mode,topic_type,source_language,account_ids,created_by)
 values(p_tenant,v_title,concat_ws(E'\n\n',v_title,v_item.note),v_mode,v_mode,v_item.language,'{}',p_user) returning id into v_content;
 if v_mode='video' then
  insert into video_project(tenant_id,content_id,title,brief,language,poster_options,duration_seconds,output_format,created_by)
  values(p_tenant,v_content,v_title,concat_ws(E'\n\n',v_title,v_item.note),v_item.language,'{"layout_mode":"auto"}',30,'vertical',p_user);
 end if;
 update operation_plan_item set content_id=v_content,updated_at=now() where tenant_id=p_tenant and id=p_item;
 return v_content;
end $$;

CREATE TABLE local_auth.login_attempt (
    key_hash text NOT NULL,
    attempts integer NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE local_auth.recovery (
    token_hash text NOT NULL,
    user_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    purpose text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT recovery_purpose_check CHECK ((purpose = ANY (ARRAY['link'::text, 'proof'::text])))
);

CREATE TABLE local_auth.session (
    token_hash text NOT NULL,
    user_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ai_profile (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    purpose text NOT NULL,
    label text NOT NULL,
    hint text,
    base_url text,
    api_key_enc text,
    model text,
    temperature numeric(3,2),
    max_tokens integer,
    enabled boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_profile_purpose_check CHECK ((purpose = ANY (ARRAY['vision'::text, 'copy_draft'::text, 'copy_caption'::text, 'translate'::text, 'topic_suggest'::text])))
);

CREATE TABLE public.app_language (
    code text NOT NULL,
    label text NOT NULL,
    market text DEFAULT ''::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.app_setting (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    category text NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    description text,
    value_type text DEFAULT 'string'::text NOT NULL,
    options jsonb,
    value text,
    value_enc text,
    is_secret boolean DEFAULT false NOT NULL,
    required boolean DEFAULT false NOT NULL,
    needs_restart boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT app_setting_category_check CHECK ((category = ANY (ARRAY['storage'::text, 'ai'::text, 'platform'::text, 'render'::text, 'notify'::text, 'general'::text]))),
    CONSTRAINT app_setting_value_type_check CHECK ((value_type = ANY (ARRAY['string'::text, 'number'::text, 'boolean'::text, 'select'::text, 'textarea'::text]))),
    CONSTRAINT chk_secret_storage CHECK (((is_secret AND (value IS NULL)) OR ((NOT is_secret) AND (value_enc IS NULL))))
);

COMMENT ON TABLE public.app_setting IS '应用配置。密钥类以 AES-256-GCM 密文存储，加密密钥仅存服务器环境变量';

COMMENT ON COLUMN public.app_setting.value_enc IS '格式 base64(iv):base64(authTag):base64(ciphertext)，由应用层加解密';

CREATE TABLE public.app_user (
    id uuid NOT NULL,
    email text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    avatar_url text,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT app_user_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])))
);

CREATE TABLE public.asset_material (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    kind text DEFAULT 'image'::text NOT NULL,
    storage_key text NOT NULL,
    file_hash text,
    mime_type text,
    width integer,
    height integer,
    duration_ms integer,
    size_bytes bigint,
    title text DEFAULT ''::text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    region text,
    season text,
    subject text[],
    source text DEFAULT 'unknown'::text NOT NULL,
    license_note text,
    license_expire_at date,
    portrait_consent boolean DEFAULT false NOT NULL,
    quality_score numeric(3,2),
    used_count integer DEFAULT 0 NOT NULL,
    last_used_at timestamp with time zone,
    ai_tags jsonb DEFAULT '{}'::jsonb NOT NULL,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ai_scene text,
    ai_landmark text,
    ai_time_of_day text,
    ai_weather text,
    ai_mood text[],
    ai_keywords text[],
    ai_orientation text,
    ai_subject_pos text,
    ai_clear_zones text[],
    ai_luminance jsonb DEFAULT '{}'::jsonb,
    ai_composition text,
    ai_dominant_colors text[],
    ai_text_safe boolean,
    ai_busyness smallint,
    ai_has_face boolean,
    ai_face_count smallint,
    ai_has_plate boolean,
    ai_has_thirdparty_logo boolean,
    ai_is_travel_asset boolean,
    ai_reject_reason text,
    ai_quality smallint,
    ai_quality_note text,
    ai_status text DEFAULT 'pending'::text NOT NULL,
    ai_error text,
    ai_model text,
    ai_tagged_at timestamp with time zone,
    human_locked text[] DEFAULT '{}'::text[] NOT NULL,
    usable boolean DEFAULT true NOT NULL,
    picked_count integer DEFAULT 0 NOT NULL,
    rejected_count integer DEFAULT 0 NOT NULL,
    ai_fit_ratios text[] DEFAULT '{}'::text[] NOT NULL,
    ai_crop_focus jsonb,
    phash text,
    ai_appeal smallint,
    ai_appeal_note text,
    gen_meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT asset_material_ai_appeal_check CHECK (((ai_appeal >= 1) AND (ai_appeal <= 5))),
    CONSTRAINT asset_material_ai_busyness_check CHECK (((ai_busyness >= 1) AND (ai_busyness <= 5))),
    CONSTRAINT asset_material_ai_orientation_check CHECK ((ai_orientation = ANY (ARRAY['竖版'::text, '横版'::text, '方版'::text]))),
    CONSTRAINT asset_material_ai_quality_check CHECK (((ai_quality >= 1) AND (ai_quality <= 5))),
    CONSTRAINT asset_material_ai_status_check CHECK ((ai_status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT asset_material_ai_subject_pos_check CHECK ((ai_subject_pos = ANY (ARRAY['上'::text, '中'::text, '下'::text, '左'::text, '右'::text, '满幅'::text, '无明显主体'::text]))),
    CONSTRAINT asset_material_ai_time_of_day_check CHECK ((ai_time_of_day = ANY (ARRAY['清晨'::text, '白天'::text, '黄昏'::text, '夜晚'::text, '不确定'::text]))),
    CONSTRAINT asset_material_ai_weather_check CHECK ((ai_weather = ANY (ARRAY['晴'::text, '阴'::text, '雨'::text, '雪'::text, '雾'::text, '室内'::text, '不确定'::text]))),
    CONSTRAINT asset_material_kind_check CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'audio'::text, 'font'::text]))),
    CONSTRAINT asset_material_source_check CHECK ((source = ANY (ARRAY['own'::text, 'licensed'::text, 'supplier'::text, 'customer'::text, 'stock'::text, 'external'::text, 'unknown'::text, 'generated'::text])))
);

COMMENT ON COLUMN public.asset_material.source IS '来源登记，可选。仅作提示，不阻断使用。';

COMMENT ON COLUMN public.asset_material.ai_clear_zones IS '有足够留白可压字的方位。自动配图时按版式需求匹配，如封面需要「上」有留白';

COMMENT ON COLUMN public.asset_material.ai_luminance IS '各方位明暗，决定压白字还是黑字。格式 {"上":"暗","中":"中","下":"亮"}';

COMMENT ON COLUMN public.asset_material.human_locked IS '人工确认过的字段名。重新打标时这些字段不被覆盖，避免机器抹掉人的判断';

COMMENT ON COLUMN public.asset_material.usable IS '这张素材能否进入选材。废片或无关素材置 false，与版权无关。';

COMMENT ON COLUMN public.asset_material.picked_count IS '被自动选中的次数';

COMMENT ON COLUMN public.asset_material.rejected_count IS '自动选中后被人工换掉的次数。比 picked_count 权重高得多';

COMMENT ON COLUMN public.asset_material.ai_fit_ratios IS '裁成这些比例后画面仍然成立。空数组表示只能按原比例用';

COMMENT ON COLUMN public.asset_material.ai_crop_focus IS '裁切锚点（百分比）。主体在这里，裁掉别的都行';

COMMENT ON COLUMN public.asset_material.phash IS 'dHash 十六进制 64 位。汉明距离 ≤6 视为相似';

COMMENT ON COLUMN public.asset_material.ai_appeal IS '宣传观感 1–5：客户看到会不会想去。与 ai_quality（技术质量）是两回事';

COMMENT ON COLUMN public.asset_material.gen_meta IS 'AI 生成图的来历：{content_id, ref_ids, prompt, model}。实拍图为空对象';

CREATE TABLE public.audit_log (
    id bigint NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id text,
    before jsonb,
    after jsonb,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.audit_log_id_seq OWNED BY public.audit_log.id;

CREATE TABLE public.content_item (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    template_id uuid,
    title text DEFAULT ''::text NOT NULL,
    topic_type text NOT NULL,
    fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    material_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    product_line text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    spec_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    max_pages integer,
    auto_picked_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    account_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    source_language text DEFAULT 'zh-CN'::text NOT NULL,
    translations jsonb DEFAULT '{}'::jsonb NOT NULL,
    brief text DEFAULT ''::text NOT NULL,
    style_id text,
    gen_mode text DEFAULT 'template'::text NOT NULL,
    gen_plan jsonb DEFAULT '{}'::jsonb NOT NULL,
    ref_material_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    gen_refs jsonb DEFAULT '{}'::jsonb NOT NULL,
    gen_material_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    aigc_spec_id uuid,
    aigc_page_count integer DEFAULT 5 NOT NULL,
    generation_status text DEFAULT 'draft'::text NOT NULL,
    master_caption text DEFAULT ''::text NOT NULL,
    master_hashtags text[] DEFAULT '{}'::text[] NOT NULL,
    inspiration_material_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    inspiration_profile jsonb DEFAULT '{}'::jsonb NOT NULL,
    workspace_archived_at timestamp with time zone,
    product_id uuid,
    product_snapshot jsonb,
    product_campaign_url text,
    CONSTRAINT content_item_aigc_page_count_check CHECK (((aigc_page_count >= 1) AND (aigc_page_count <= 12))),
    CONSTRAINT content_item_gen_mode_check CHECK ((gen_mode = ANY (ARRAY['template'::text, 'aigc'::text, 'video'::text, 'manual'::text]))),
    CONSTRAINT content_item_generation_status_check CHECK ((generation_status = ANY (ARRAY['draft'::text, 'planned'::text, 'queued'::text, 'running'::text, 'done'::text, 'partial'::text, 'failed'::text]))),
    CONSTRAINT content_item_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'rendering'::text, 'ready'::text, 'published'::text, 'archived'::text])))
);

COMMENT ON COLUMN public.content_item.spec_ids IS '要生成的平台规格。空数组表示全部启用的规格';

COMMENT ON COLUMN public.content_item.max_pages IS '页数上限，覆盖版式默认值。空表示按版式来';

COMMENT ON COLUMN public.content_item.account_ids IS '要分发到哪些账号。空数组表示全部启用账号';

COMMENT ON COLUMN public.content_item.translations IS '其他语言的版面字段，形如 {"ja": {...}, "en": {...}}。缺失时回退到 fields';

COMMENT ON COLUMN public.content_item.brief IS '运营输入的选题/方向原文。起草版面文案和生成各账号正文都要带上它';

COMMENT ON COLUMN public.content_item.style_id IS '风格包 id，见 lib/render/styles.ts。null=默认，random=每次随机';

COMMENT ON COLUMN public.content_item.gen_mode IS 'template=按版式母题渲染；aigc=调生图模型直接出图';

COMMENT ON COLUMN public.content_item.gen_plan IS '生图方案：{scene, textOnImage:{title,sub,foot}, style, mode:draw|plate, sizes[], n, quality}';

COMMENT ON COLUMN public.content_item.ref_material_ids IS '生图参考的实拍图（素材库 id，≤3 张），与 gen_refs.photos 同步';

COMMENT ON COLUMN public.content_item.gen_refs IS '生图参考项：{photos, logo, qr[], website}。勾了的既作为参考，也叠进成品/写进正文';

COMMENT ON COLUMN public.content_item.gen_material_ids IS '这条内容生成并回流进素材库的图（asset_material.id）';

COMMENT ON COLUMN public.content_item.inspiration_material_ids IS '外部上传的灵感参考，仅用于提炼构图/色彩/光线/摄影风格，不作为发布素材';

COMMENT ON COLUMN public.content_item.inspiration_profile IS '视觉模型从外部灵感图提炼的结构化特征，不包含原图文字、logo、人物身份';

CREATE TABLE public.content_render (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    content_id uuid NOT NULL,
    spec_id uuid NOT NULL,
    language text DEFAULT 'zh-CN'::text NOT NULL,
    image_keys text[] DEFAULT '{}'::text[] NOT NULL,
    cover_key text,
    caption text DEFAULT ''::text NOT NULL,
    hashtags text[] DEFAULT '{}'::text[] NOT NULL,
    engine text DEFAULT 'satori'::text NOT NULL,
    template_version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    error_msg text,
    rendered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    account_id uuid,
    CONSTRAINT content_render_engine_check CHECK ((engine = ANY (ARRAY['satori'::text, 'playwright'::text, 'aigc'::text, 'video'::text, 'manual'::text]))),
    CONSTRAINT content_render_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'rendering'::text, 'done'::text, 'failed'::text])))
);

CREATE TABLE public.copy_block (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    hint text,
    content text DEFAULT ''::text NOT NULL,
    use_for text[] DEFAULT '{}'::text[] NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.layout_template (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    parent_id uuid,
    name text NOT NULL,
    topic_type text NOT NULL,
    field_schema jsonb DEFAULT '[]'::jsonb NOT NULL,
    spec jsonb DEFAULT '{}'::jsonb NOT NULL,
    color_scheme jsonb DEFAULT '{}'::jsonb NOT NULL,
    page_count integer DEFAULT 7 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    is_customized boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT layout_template_topic_type_check CHECK ((topic_type = ANY (ARRAY['compare'::text, 'pitfall'::text, 'checklist'::text, 'case'::text, 'proof'::text, 'timely'::text, 'brand'::text])))
);

CREATE TABLE public.membership (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT membership_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'member'::text, 'lead'::text, 'operator'::text, 'producer'::text, 'viewer'::text]))),
    CONSTRAINT membership_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])))
);

CREATE TABLE public.native_publication_snapshot (
    tenant_id uuid NOT NULL,
    channels jsonb DEFAULT '[]'::jsonb NOT NULL,
    attempted_at timestamp with time zone,
    requested_at timestamp with time zone,
    CONSTRAINT native_publication_snapshot_channels_check CHECK ((jsonb_typeof(channels) = 'array'::text))
);

CREATE TABLE public.operation_day (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    plan_date date NOT NULL,
    instructions text DEFAULT ''::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.operation_plan_item (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    platform text NOT NULL,
    ordinal integer NOT NULL,
    language text NOT NULL,
    destination text DEFAULT ''::text NOT NULL,
    topic text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    goal text NOT NULL,
    planned_at timestamp with time zone NOT NULL,
    content_id uuid,
    task_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    product_id uuid,
    CONSTRAINT operation_plan_item_goal_check CHECK ((goal = ANY (ARRAY['public'::text, 'inbox'::text]))),
    CONSTRAINT operation_plan_item_language_check CHECK ((language = ANY (ARRAY['zh-CN'::text, 'zh-TW'::text, 'en'::text, 'ja'::text]))),
    CONSTRAINT operation_plan_item_ordinal_check CHECK (((ordinal >= 1) AND (ordinal <= 50))),
    CONSTRAINT operation_plan_item_platform_check CHECK ((platform = ANY (ARRAY['facebook'::text, 'instagram'::text, 'threads'::text, 'x'::text, 'youtube'::text, 'tiktok'::text, 'xiaohongshu'::text])))
);

CREATE TABLE public.platform_spec (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    platform text NOT NULL,
    form text NOT NULL,
    label text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    aspect_ratio text NOT NULL,
    max_images integer,
    caption_limit integer,
    hashtag_limit integer,
    safe_area jsonb DEFAULT '{}'::jsonb NOT NULL,
    layout_mode text DEFAULT 'vertical'::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    platform_label text,
    CONSTRAINT platform_spec_layout_mode_check CHECK ((layout_mode = ANY (ARRAY['vertical'::text, 'square'::text, 'horizontal'::text, 'fullscreen'::text])))
);

COMMENT ON COLUMN public.platform_spec.platform_label IS '平台显示名（如「小红书」）。同一 platform 的多条规格共用，取任意一条即可';

CREATE TABLE public.publication_snapshot (
    tenant_id uuid NOT NULL,
    posts jsonb DEFAULT '[]'::jsonb NOT NULL,
    synced_at timestamp with time zone,
    attempted_at timestamp with time zone NOT NULL,
    error text,
    channels jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT publication_snapshot_channels_check CHECK ((jsonb_typeof(channels) = 'array'::text)),
    CONSTRAINT publication_snapshot_posts_check CHECK ((jsonb_typeof(posts) = 'array'::text))
);

CREATE TABLE public.publish_task (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    content_id uuid NOT NULL,
    account_id uuid NOT NULL,
    scheduled_at timestamp with time zone,
    status text DEFAULT 'pending'::text NOT NULL,
    published_at timestamp with time zone,
    published_url text,
    external_id text,
    error text,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    postiz_post_id text,
    postiz_status text,
    postiz_synced_at timestamp with time zone,
    postiz_checked_at timestamp with time zone,
    postiz_sync_error text,
    submitted_by uuid,
    submitted_username text,
    submitted_at timestamp with time zone,
    manual_published_url text,
    manual_confirmed_at timestamp with time zone,
    manual_confirmed_by uuid,
    manual_confirmed_username text,
    closed_at timestamp with time zone,
    closed_reason text,
    closed_username text,
    CONSTRAINT publish_manual_confirmation_complete CHECK ((((manual_confirmed_at IS NULL) AND (manual_published_url IS NULL)) OR ((manual_confirmed_at IS NOT NULL) AND (manual_published_url IS NOT NULL)))),
    CONSTRAINT publish_task_closure_complete CHECK ((((closed_at IS NULL) AND (closed_reason IS NULL) AND (closed_username IS NULL)) OR ((closed_at IS NOT NULL) AND (closed_reason IS NOT NULL) AND ((length(TRIM(BOTH FROM closed_reason)) >= 8) AND (length(TRIM(BOTH FROM closed_reason)) <= 500)) AND (closed_username IS NOT NULL)))),
    CONSTRAINT publish_task_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'published'::text, 'skipped'::text, 'failed'::text])))
);

COMMENT ON TABLE public.publish_task IS '一条内容 × 一个账号 = 一个发布任务。当前阶段是人工发布的核对清单';

COMMENT ON COLUMN public.publish_task.published_url IS '发布后贴回的链接。查重复、看数据、应对申诉都靠它';

COMMENT ON COLUMN public.publish_task.postiz_post_id IS 'Postiz Public API 返回的任务编号，用于防重复和回查发布结果';

COMMENT ON COLUMN public.publish_task.postiz_status IS '最近一次同步到的 Postiz 状态；不替代本表的发布总账状态';

CREATE TABLE public.social_account (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    spec_id uuid NOT NULL,
    name text NOT NULL,
    handle text,
    positioning text DEFAULT ''::text NOT NULL,
    tone text DEFAULT ''::text NOT NULL,
    brand jsonb DEFAULT '{}'::jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    fixed_cover_id uuid,
    fixed_back_id uuid,
    language text DEFAULT 'zh-CN'::text NOT NULL,
    management_info jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT social_account_management_info_check CHECK ((jsonb_typeof(management_info) = 'object'::text))
);

COMMENT ON COLUMN public.social_account.brand IS '账号级品牌覆盖：badge / logoLight / logoDark / fontScheme / 各色值';

COMMENT ON COLUMN public.social_account.fixed_cover_id IS '固定封面图。设了就不再自动选封面 —— 系列内容第一张一致是识别度来源';

COMMENT ON COLUMN public.social_account.fixed_back_id IS '固定封底图。渲染时自动追加为最后一页，通常是引导关注/联系方式那张';

COMMENT ON COLUMN public.social_account.language IS '这个号发什么语言。渲染选字体、文案选语气都看它';

COMMENT ON COLUMN public.social_account.management_info IS '内部登录与管理说明；禁止存储密码、验证码或邀请令牌';

CREATE TABLE public.tenant (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    brand_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    feature_flags jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text])))
);

COMMENT ON COLUMN public.tenant.brand_config IS 'logo / 色卡 / 角标 / 抬头 / 字体风格 / 站点标题。键见 app/api/brand/route.ts 的白名单';

CREATE TABLE public.topic (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    title text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    status text DEFAULT 'idea'::text NOT NULL,
    region text,
    season text,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    account_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    priority integer DEFAULT 3 NOT NULL,
    content_id uuid,
    used_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT topic_priority_check CHECK (((priority >= 1) AND (priority <= 5))),
    CONSTRAINT topic_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'ai'::text, 'hotspot'::text, 'competitor'::text, 'question'::text, 'seasonal'::text]))),
    CONSTRAINT topic_status_check CHECK ((status = ANY (ARRAY['idea'::text, 'picked'::text, 'used'::text, 'dropped'::text])))
);

COMMENT ON COLUMN public.topic.source IS 'manual 人工 / ai 模型建议 / hotspot 自动抓的热点 / competitor 对标账号 / question 客人常问 / seasonal 季节性';

COMMENT ON COLUMN public.topic.content_id IS '用掉后指向产出的内容。同一个角度反复发会掉量，靠它查重';

CREATE TABLE public.usage_record (
    id bigint NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    metric text NOT NULL,
    scope text,
    quantity numeric DEFAULT 0 NOT NULL,
    cost_usd numeric(12,6) DEFAULT 0 NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT usage_record_metric_check CHECK ((metric = ANY (ARRAY['llm_tokens'::text, 'render_count'::text, 'storage_bytes'::text, 'publish_count'::text, 'asset_upload'::text])))
);

CREATE SEQUENCE public.usage_record_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.usage_record_id_seq OWNED BY public.usage_record.id;

ALTER TABLE ONLY public.audit_log ALTER COLUMN id SET DEFAULT nextval('public.audit_log_id_seq'::regclass);

ALTER TABLE ONLY public.usage_record ALTER COLUMN id SET DEFAULT nextval('public.usage_record_id_seq'::regclass);

ALTER TABLE ONLY local_auth.login_attempt
    ADD CONSTRAINT login_attempt_pkey PRIMARY KEY (key_hash);

ALTER TABLE ONLY local_auth.recovery
    ADD CONSTRAINT recovery_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY local_auth.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.ai_profile
    ADD CONSTRAINT ai_profile_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_profile
    ADD CONSTRAINT ai_profile_tenant_id_purpose_key UNIQUE (tenant_id, purpose);

ALTER TABLE ONLY public.app_language
    ADD CONSTRAINT app_language_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.app_setting
    ADD CONSTRAINT app_setting_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.app_setting
    ADD CONSTRAINT app_setting_tenant_id_key_key UNIQUE (tenant_id, key);

ALTER TABLE ONLY public.app_user
    ADD CONSTRAINT app_user_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.asset_material
    ADD CONSTRAINT asset_material_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.asset_material
    ADD CONSTRAINT asset_material_tenant_identity UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.content_item
    ADD CONSTRAINT content_item_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_content_id_page_no_key UNIQUE (content_id, page_no);

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.content_render
    ADD CONSTRAINT content_render_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.copy_block
    ADD CONSTRAINT copy_block_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.copy_block
    ADD CONSTRAINT copy_block_tenant_id_key_key UNIQUE (tenant_id, key);

ALTER TABLE ONLY public.layout_template
    ADD CONSTRAINT layout_template_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.membership
    ADD CONSTRAINT membership_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.membership
    ADD CONSTRAINT membership_user_id_tenant_id_key UNIQUE (user_id, tenant_id);

ALTER TABLE ONLY public.native_publication_snapshot
    ADD CONSTRAINT native_publication_snapshot_pkey PRIMARY KEY (tenant_id);

ALTER TABLE ONLY public.operation_day
    ADD CONSTRAINT operation_day_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.operation_day
    ADD CONSTRAINT operation_day_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.operation_day
    ADD CONSTRAINT operation_day_tenant_id_plan_date_key UNIQUE (tenant_id, plan_date);

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_item_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_item_tenant_id_plan_id_platform_ordinal_key UNIQUE (tenant_id, plan_id, platform, ordinal);

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_tenant_identity UNIQUE (tenant_id, id);

ALTER TABLE ONLY public.platform_spec
    ADD CONSTRAINT platform_spec_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_spec
    ADD CONSTRAINT platform_spec_platform_form_key UNIQUE (platform, form);

ALTER TABLE ONLY public.publication_snapshot
    ADD CONSTRAINT publication_snapshot_pkey PRIMARY KEY (tenant_id);

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_content_id_account_id_key UNIQUE (content_id, account_id);

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_tenant_id_name_key UNIQUE (tenant_id, name);

ALTER TABLE ONLY public.tenant
    ADD CONSTRAINT tenant_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tenant
    ADD CONSTRAINT tenant_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.topic
    ADD CONSTRAINT topic_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.asset_material
    ADD CONSTRAINT uq_material_hash UNIQUE (tenant_id, file_hash);

ALTER TABLE ONLY public.usage_record
    ADD CONSTRAINT usage_record_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.video_project
    ADD CONSTRAINT video_project_pkey PRIMARY KEY (id);

CREATE INDEX local_attempt_expiry ON local_auth.login_attempt USING btree (expires_at);

CREATE INDEX local_recovery_expiry ON local_auth.recovery USING btree (expires_at);

CREATE INDEX local_recovery_user ON local_auth.recovery USING btree (user_id);

CREATE INDEX local_session_expiry ON local_auth.session USING btree (expires_at);

CREATE INDEX local_session_user ON local_auth.session USING btree (user_id);

CREATE INDEX idx_audit_entity ON public.audit_log USING btree (entity_type, entity_id);

CREATE INDEX idx_audit_tenant_time ON public.audit_log USING btree (tenant_id, occurred_at DESC);

CREATE INDEX idx_content_page_content ON public.content_page USING btree (tenant_id, content_id, page_no);

CREATE INDEX idx_content_page_queue ON public.content_page USING btree (status, queued_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text, 'compositing'::text]));

CREATE INDEX idx_content_status ON public.content_item USING btree (tenant_id, status);

CREATE INDEX idx_content_tenant ON public.content_item USING btree (tenant_id, created_at DESC);

CREATE INDEX idx_material_ai_keywords ON public.asset_material USING gin (ai_keywords);

CREATE INDEX idx_material_ai_status ON public.asset_material USING btree (tenant_id, ai_status);

CREATE INDEX idx_material_appeal ON public.asset_material USING btree (tenant_id, ai_appeal);

CREATE INDEX idx_material_clear_zones ON public.asset_material USING gin (ai_clear_zones);

CREATE INDEX idx_material_fit_ratios ON public.asset_material USING gin (ai_fit_ratios);

CREATE INDEX idx_material_source ON public.asset_material USING btree (tenant_id, source);

CREATE INDEX idx_material_subject ON public.asset_material USING gin (subject);

CREATE INDEX idx_material_tags ON public.asset_material USING gin (tags);

CREATE INDEX idx_material_tenant ON public.asset_material USING btree (tenant_id, created_at DESC);

CREATE INDEX idx_membership_tenant ON public.membership USING btree (tenant_id);

CREATE INDEX idx_membership_user ON public.membership USING btree (user_id) WHERE (status = 'active'::text);

CREATE INDEX idx_publish_task_due ON public.publish_task USING btree (tenant_id, status, scheduled_at);

CREATE INDEX idx_render_content ON public.content_render USING btree (content_id);

CREATE INDEX idx_render_status ON public.content_render USING btree (tenant_id, status);

CREATE INDEX idx_setting_tenant ON public.app_setting USING btree (tenant_id, category, sort_order);

CREATE INDEX idx_template_tenant ON public.layout_template USING btree (tenant_id, topic_type) WHERE enabled;

CREATE INDEX idx_topic_status ON public.topic USING btree (tenant_id, status, priority DESC, created_at DESC);

CREATE INDEX idx_usage_metric ON public.usage_record USING btree (tenant_id, metric, occurred_at DESC);

CREATE INDEX idx_usage_tenant_time ON public.usage_record USING btree (tenant_id, occurred_at DESC);

CREATE INDEX idx_video_project_tenant ON public.video_project USING btree (tenant_id, updated_at DESC);

CREATE UNIQUE INDEX operation_plan_content_once ON public.operation_plan_item USING btree (tenant_id, platform, content_id) WHERE (content_id IS NOT NULL);

CREATE UNIQUE INDEX operation_plan_task_once ON public.operation_plan_item USING btree (tenant_id, task_id) WHERE (task_id IS NOT NULL);

CREATE INDEX publish_task_newest_idx ON public.publish_task USING btree (tenant_id, created_at DESC, id DESC);

CREATE INDEX publish_task_sync_due_idx ON public.publish_task USING btree (tenant_id, postiz_checked_at NULLS FIRST) WHERE (postiz_post_id IS NOT NULL);

CREATE UNIQUE INDEX uq_render_account ON public.content_render USING btree (content_id, account_id, language);

CREATE UNIQUE INDEX video_project_content_unique ON public.video_project USING btree (content_id) WHERE (content_id IS NOT NULL);

CREATE TRIGGER guard_image_content_delete BEFORE DELETE ON public.content_item FOR EACH ROW EXECUTE FUNCTION public.guard_content_delivery();

CREATE TRIGGER guard_image_page_write BEFORE INSERT OR UPDATE ON public.content_page FOR EACH ROW EXECUTE FUNCTION public.guard_content_delivery();

CREATE TRIGGER guard_image_render_write BEFORE INSERT OR UPDATE ON public.content_render FOR EACH ROW EXECUTE FUNCTION public.guard_content_delivery();

CREATE TRIGGER guard_image_task_write BEFORE INSERT OR UPDATE ON public.publish_task FOR EACH ROW EXECUTE FUNCTION public.guard_content_delivery();

CREATE TRIGGER trg_app_user_updated BEFORE UPDATE ON public.app_user FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_content_updated BEFORE UPDATE ON public.content_item FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_material_updated BEFORE UPDATE ON public.asset_material FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_setting_updated BEFORE UPDATE ON public.app_setting FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_template_updated BEFORE UPDATE ON public.layout_template FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_tenant_updated BEFORE UPDATE ON public.tenant FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE ONLY local_auth.recovery
    ADD CONSTRAINT recovery_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY local_auth.recovery
    ADD CONSTRAINT recovery_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY local_auth.session
    ADD CONSTRAINT session_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY local_auth.session
    ADD CONSTRAINT session_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_profile
    ADD CONSTRAINT ai_profile_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_profile
    ADD CONSTRAINT ai_profile_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.app_setting
    ADD CONSTRAINT app_setting_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.app_setting
    ADD CONSTRAINT app_setting_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.app_user
    ADD CONSTRAINT app_user_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.asset_material
    ADD CONSTRAINT asset_material_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.asset_material
    ADD CONSTRAINT asset_material_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.content_item
    ADD CONSTRAINT content_item_aigc_spec_id_fkey FOREIGN KEY (aigc_spec_id) REFERENCES public.platform_spec(id);

ALTER TABLE ONLY public.content_item
    ADD CONSTRAINT content_item_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.content_item
    ADD CONSTRAINT content_item_source_language_fkey FOREIGN KEY (source_language) REFERENCES public.app_language(code);

ALTER TABLE ONLY public.content_item
    ADD CONSTRAINT content_item_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.layout_template(id);

ALTER TABLE ONLY public.content_item
    ADD CONSTRAINT content_item_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_background_material_id_fkey FOREIGN KEY (background_material_id) REFERENCES public.asset_material(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_content_id_fkey FOREIGN KEY (content_id) REFERENCES public.content_item(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_generated_material_id_fkey FOREIGN KEY (generated_material_id) REFERENCES public.asset_material(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_reference_material_id_fkey FOREIGN KEY (reference_material_id) REFERENCES public.asset_material(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.content_page
    ADD CONSTRAINT content_page_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_render
    ADD CONSTRAINT content_render_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.social_account(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_render
    ADD CONSTRAINT content_render_content_id_fkey FOREIGN KEY (content_id) REFERENCES public.content_item(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_render
    ADD CONSTRAINT content_render_spec_id_fkey FOREIGN KEY (spec_id) REFERENCES public.platform_spec(id);

ALTER TABLE ONLY public.content_render
    ADD CONSTRAINT content_render_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.copy_block
    ADD CONSTRAINT copy_block_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.copy_block
    ADD CONSTRAINT copy_block_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.layout_template
    ADD CONSTRAINT layout_template_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.layout_template(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.layout_template
    ADD CONSTRAINT layout_template_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.membership
    ADD CONSTRAINT membership_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.membership
    ADD CONSTRAINT membership_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_user(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.native_publication_snapshot
    ADD CONSTRAINT native_publication_snapshot_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.operation_day
    ADD CONSTRAINT operation_day_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.operation_day
    ADD CONSTRAINT operation_day_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id);

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_item_content_id_fkey FOREIGN KEY (content_id) REFERENCES public.content_item(id);

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_item_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.publish_task(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_item_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id);

ALTER TABLE ONLY public.operation_plan_item
    ADD CONSTRAINT operation_plan_item_tenant_id_plan_id_fkey FOREIGN KEY (tenant_id, plan_id) REFERENCES public.operation_day(tenant_id, id);

ALTER TABLE ONLY public.publication_snapshot
    ADD CONSTRAINT publication_snapshot_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.social_account(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_content_id_fkey FOREIGN KEY (content_id) REFERENCES public.content_item(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_manual_confirmed_by_fkey FOREIGN KEY (manual_confirmed_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.publish_task
    ADD CONSTRAINT publish_task_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_fixed_back_id_fkey FOREIGN KEY (fixed_back_id) REFERENCES public.asset_material(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_fixed_cover_id_fkey FOREIGN KEY (fixed_cover_id) REFERENCES public.asset_material(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_language_fkey FOREIGN KEY (language) REFERENCES public.app_language(code);

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_spec_id_fkey FOREIGN KEY (spec_id) REFERENCES public.platform_spec(id);

ALTER TABLE ONLY public.social_account
    ADD CONSTRAINT social_account_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.topic
    ADD CONSTRAINT topic_content_id_fkey FOREIGN KEY (content_id) REFERENCES public.content_item(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.topic
    ADD CONSTRAINT topic_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.topic
    ADD CONSTRAINT topic_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.usage_record
    ADD CONSTRAINT usage_record_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.usage_record
    ADD CONSTRAINT usage_record_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.video_project
    ADD CONSTRAINT video_project_content_id_fkey FOREIGN KEY (content_id) REFERENCES public.content_item(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.video_project
    ADD CONSTRAINT video_project_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.video_project
    ADD CONSTRAINT video_project_music_asset_id_fkey FOREIGN KEY (music_asset_id) REFERENCES public.asset_material(id);

ALTER TABLE ONLY public.video_project
    ADD CONSTRAINT video_project_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenant(id) ON DELETE CASCADE;

ALTER TABLE public.ai_profile ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.app_setting ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.app_user ENABLE ROW LEVEL SECURITY;

CREATE POLICY app_user_select ON public.app_user FOR SELECT USING (((id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.membership m
  WHERE ((m.user_id = app_user.id) AND (m.tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)))))));

CREATE POLICY app_user_update_self ON public.app_user FOR UPDATE USING ((id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.asset_material ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_select ON public.audit_log FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.content_item ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.content_page ENABLE ROW LEVEL SECURITY;

CREATE POLICY content_page_tenant_read ON public.content_page FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.content_render ENABLE ROW LEVEL SECURITY;

CREATE POLICY content_rw ON public.content_item USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.copy_block ENABLE ROW LEVEL SECURITY;

CREATE POLICY copy_block_read ON public.copy_block FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY copy_block_write ON public.copy_block USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.layout_template ENABLE ROW LEVEL SECURITY;

CREATE POLICY material_rw ON public.asset_material USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.membership ENABLE ROW LEVEL SECURITY;

CREATE POLICY membership_select ON public.membership FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY membership_write ON public.membership USING (public.is_tenant_admin(tenant_id)) WITH CHECK (public.is_tenant_admin(tenant_id));

CREATE POLICY native_publication_read ON public.native_publication_snapshot FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.native_publication_snapshot ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.operation_day ENABLE ROW LEVEL SECURITY;

CREATE POLICY operation_day_read ON public.operation_day FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.operation_plan_item ENABLE ROW LEVEL SECURITY;

CREATE POLICY operation_plan_read ON public.operation_plan_item FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.platform_spec ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.publication_snapshot ENABLE ROW LEVEL SECURITY;

CREATE POLICY publication_snapshot_read ON public.publication_snapshot FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.publish_task ENABLE ROW LEVEL SECURITY;

CREATE POLICY publish_task_read ON public.publish_task FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY publish_task_write ON public.publish_task USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY render_rw ON public.content_render USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.social_account ENABLE ROW LEVEL SECURITY;

CREATE POLICY social_account_read ON public.social_account FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY social_account_write ON public.social_account USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY spec_select ON public.platform_spec FOR SELECT USING ((auth.uid() IS NOT NULL));

CREATE POLICY template_select ON public.layout_template FOR SELECT USING (((tenant_id IS NULL) OR (tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))));

CREATE POLICY template_write ON public.layout_template USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.tenant ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_select ON public.tenant FOR SELECT USING ((id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY tenant_update ON public.tenant FOR UPDATE USING (public.is_tenant_admin(id));

ALTER TABLE public.topic ENABLE ROW LEVEL SECURITY;

CREATE POLICY topic_read ON public.topic FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

CREATE POLICY topic_write ON public.topic USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.usage_record ENABLE ROW LEVEL SECURITY;

CREATE POLICY usage_select ON public.usage_record FOR SELECT USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

ALTER TABLE public.video_project ENABLE ROW LEVEL SECURITY;

CREATE POLICY video_project_rw ON public.video_project USING ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids))) WITH CHECK ((tenant_id IN ( SELECT public.current_tenant_ids() AS current_tenant_ids)));

-- ---------- 挂在 auth.users 上的对象 ----------
CREATE OR REPLACE TRIGGER trg_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();
-- 云端 Supabase 的 auth.users 属主是 supabase_auth_admin，postgres 不能在上面建索引；
-- 这条索引只服务本机数据库模式的邮箱唯一性，建不了就跳过，不能让整个迁移回滚。
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS local_auth_unique_email ON auth.users USING btree (lower(email)) WHERE ((email IS NOT NULL) AND (email <> ''::text));
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '跳过 auth.users 上的邮箱唯一索引（托管环境由认证服务自行保证）';
END $$;

-- ---------- 全局参考数据：发布语言、平台规格 ----------
INSERT INTO public.app_language (code, label, market, enabled, sort_order) VALUES ('zh-CN', '简体中文', '面向中国大陆读者。用简体中文和大陆读者熟悉的说法，贴近所在平台的阅读习惯。', true, 10);
INSERT INTO public.app_language (code, label, market, enabled, sort_order) VALUES ('zh-TW', '繁体中文', '面向台湾、香港读者。用台港惯用词和繁体字，不要出现大陆网络流行语。', true, 20);
INSERT INTO public.app_language (code, label, market, enabled, sort_order) VALUES ('ja', '日文', '面向日本读者。语气克制，避免夸张表达和感叹号，敬体（です・ます）为主。', true, 30);
INSERT INTO public.app_language (code, label, market, enabled, sort_order) VALUES ('en', 'English', '面向英文读者。句子短，背景信息给简短说明，避免中式英文直译。', true, 40);

INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('5aa5bec3-cbaa-4e03-9060-8f0f70c9ee5e', 'xiaohongshu', 'carousel', '小红书 图文', 1080, 1440, '3:4', 18, 1000, 10, '{}', 'vertical', true, 10, '小红书');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('25ce0f2f-7515-432b-8859-712a8b0897fa', 'instagram', 'carousel', 'IG 轮播', 1080, 1350, '4:5', 10, 2200, 30, '{}', 'vertical', true, 20, 'Instagram');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('ad02fca7-8112-4903-aa18-2e7ccea77758', 'instagram', 'story', 'IG Story', 1080, 1920, '9:16', 2, 0, 0, '{}', 'fullscreen', true, 30, 'Instagram');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('332ea376-35ef-4c4b-b92b-460a637ed2b2', 'facebook', 'single', 'FB 横版', 1200, 630, '1.91:1', 5, 3000, 10, '{}', 'horizontal', true, 40, 'Facebook');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('077f177e-413e-4917-921f-4e1e59f541c1', 'shared', 'square', '通用方版', 1080, 1080, '1:1', 9, 1000, 10, '{}', 'square', true, 50, '通用');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('cbcae248-83c8-41ed-aace-6ff2260fe474', 'tiktok', 'story', 'TikTok 竖屏', 1080, 1920, '9:16', 2, 2200, 10, '{}', 'fullscreen', true, 35, 'TikTok');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('893e5de7-13dc-4a59-9a2e-020597e08b58', 'wechat_mp', 'cover', '公众号 头图', 900, 383, '2.35:1', 1, 6000, 0, '{}', 'horizontal', true, 60, '微信公众号');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('8cd873c0-5817-4932-83a6-9b4e9af56259', 'wechat_mp', 'article', '公众号 正文配图', 900, 1200, '3:4', 8, 6000, 0, '{}', 'vertical', true, 61, '微信公众号');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('47fa3ae9-43df-4f43-85d3-567f1aabf073', 'threads', 'carousel', 'Threads 图文', 1080, 1350, '4:5', 10, 500, 10, '{}', 'vertical', true, 36, 'Threads');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('253cad23-d265-4582-adf6-1a22cc41df43', 'x', 'carousel', 'X 图文', 1200, 675, '16:9', 4, 280, 5, '{}', 'horizontal', true, 37, 'X');
INSERT INTO public.platform_spec (id, platform, form, label, width, height, aspect_ratio, max_images, caption_limit, hashtag_limit, safe_area, layout_mode, enabled, sort_order, platform_label) VALUES ('db53bd0d-902c-4d85-8469-eed265e3e66e', 'youtube', 'video', 'YouTube 视频', 1920, 1080, '16:9', 1, 5000, 15, '{}', 'horizontal', true, 38, 'YouTube');

-- ---------- 授权 ----------
-- Supabase 默认把 public 里的新对象授予接口角色；先全部收回，再按需要逐项授予。
REVOKE ALL ON FUNCTION public.append_motion_poster_accounts(uuid,uuid,uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.append_motion_poster_accounts(uuid,uuid,uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.bump_picked(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bump_picked(uuid[]) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.bump_picked(uuid[]) TO anon;
GRANT EXECUTE ON FUNCTION public.bump_picked(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bump_picked(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.bump_rejected(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bump_rejected(uuid[]) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.bump_rejected(uuid[]) TO anon;
GRANT EXECUTE ON FUNCTION public.bump_rejected(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bump_rejected(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.bump_used(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bump_used(uuid[]) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.bump_used(uuid[]) TO anon;
GRANT EXECUTE ON FUNCTION public.bump_used(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bump_used(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.change_team_member(uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.change_team_member(uuid,uuid,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.claim_content_page_job() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_content_page_job() TO service_role;
REVOKE ALL ON FUNCTION public.claim_content_page_job(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_content_page_job(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.claim_motion_poster_job() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_motion_poster_job() TO service_role;
REVOKE ALL ON FUNCTION public.claim_motion_poster_job(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_motion_poster_job(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.content_workflow_overview(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.content_workflow_overview(uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.content_workflow_overview(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.content_workflow_overview(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.content_workflow_overview(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.current_tenant_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_tenant_ids() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_tenant_ids() TO anon;
GRANT EXECUTE ON FUNCTION public.current_tenant_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_tenant_ids() TO service_role;
REVOKE ALL ON FUNCTION public.db_size_bytes() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.db_size_bytes() TO service_role;
REVOKE ALL ON FUNCTION public.delete_unsubmitted_image_content(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_unsubmitted_image_content(uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.edit_unsubmitted_image_caption(uuid,uuid,text,text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.edit_unsubmitted_image_caption(uuid,uuid,text,text[]) TO service_role;
REVOKE ALL ON FUNCTION public.ensure_operation_day(uuid,uuid,date,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ensure_operation_day(uuid,uuid,date,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.guard_content_delivery() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.guard_content_delivery() TO service_role;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO anon;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO service_role;
REVOKE ALL ON FUNCTION public.is_tenant_admin(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin(uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.manage_unsubmitted_video(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_unsubmitted_video(uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer) TO anon;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer) TO service_role;
REVOKE ALL ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean) TO anon;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean) TO anon;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean,integer) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean,integer) TO anon;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pick_materials(uuid,text,text,boolean,text,text,text[],uuid[],integer,integer,boolean,boolean,text,boolean,integer) TO service_role;
REVOKE ALL ON FUNCTION public.prepare_image_publication(uuid,uuid,uuid,timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_image_publication(uuid,uuid,uuid,timestamp with time zone) TO service_role;
REVOKE ALL ON FUNCTION public.publish_motion_poster(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publish_motion_poster(uuid,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.request_native_publication_sync(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_native_publication_sync(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.save_manual_content(uuid,uuid,uuid,text,text,uuid[],text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_manual_content(uuid,uuid,uuid,text,text,uuid[],text[]) TO service_role;
REVOKE ALL ON FUNCTION public.save_manual_content(uuid,uuid,uuid,text,text,uuid[],text[],text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_manual_content(uuid,uuid,uuid,text,text,uuid[],text[],text) TO service_role;
REVOKE ALL ON FUNCTION public.save_native_publication_snapshot(uuid,timestamp with time zone,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_native_publication_snapshot(uuid,timestamp with time zone,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.save_publication_snapshot(uuid,timestamp with time zone,jsonb,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_publication_snapshot(uuid,timestamp with time zone,jsonb,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.seed_workspace(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.seed_workspace(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO anon;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO service_role;
REVOKE ALL ON FUNCTION public.start_operation_content(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_operation_content(uuid,uuid,uuid) TO service_role;
REVOKE ALL ON SEQUENCE public.audit_log_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.audit_log_id_seq TO anon;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.audit_log_id_seq TO authenticated;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.audit_log_id_seq TO service_role;
REVOKE ALL ON SEQUENCE public.usage_record_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.usage_record_id_seq TO anon;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.usage_record_id_seq TO authenticated;
GRANT SELECT, UPDATE, USAGE ON SEQUENCE public.usage_record_id_seq TO service_role;
REVOKE ALL ON TABLE local_auth.login_attempt FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE local_auth.recovery FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE local_auth.session FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.ai_profile FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ai_profile TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ai_profile TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ai_profile TO service_role;
REVOKE ALL ON TABLE public.app_language FROM PUBLIC, anon, authenticated, service_role;
-- 发布语言是所有工作区共用的参考数据，说明文字会进提示词：登录用户只读，匿名不可见，只有服务端能改。
GRANT SELECT ON TABLE public.app_language TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.app_language TO service_role;
REVOKE ALL ON TABLE public.app_setting FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.app_setting TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.app_setting TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.app_setting TO service_role;
REVOKE ALL ON TABLE public.app_user FROM PUBLIC, anon, authenticated, service_role;
-- 用户只能改自己的显示名和头像；邮箱和状态决定登录与成员归属，只能由服务端改。
GRANT SELECT ON TABLE public.app_user TO authenticated;
GRANT UPDATE (name, avatar_url, updated_at) ON TABLE public.app_user TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.app_user TO service_role;
REVOKE ALL ON TABLE public.asset_material FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.asset_material TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.asset_material TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.asset_material TO service_role;
REVOKE ALL ON TABLE public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.audit_log TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.audit_log TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.audit_log TO service_role;
REVOKE ALL ON TABLE public.content_item FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_item TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_item TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_item TO service_role;
REVOKE ALL ON TABLE public.content_page FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_page TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_page TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_page TO service_role;
REVOKE ALL ON TABLE public.content_render FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_render TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_render TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.content_render TO service_role;
REVOKE ALL ON TABLE public.copy_block FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.copy_block TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.copy_block TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.copy_block TO service_role;
REVOKE ALL ON TABLE public.layout_template FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.layout_template TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.layout_template TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.layout_template TO service_role;
REVOKE ALL ON TABLE public.membership FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.membership TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.membership TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.membership TO service_role;
REVOKE ALL ON TABLE public.native_publication_snapshot FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.native_publication_snapshot TO service_role;
GRANT SELECT ON TABLE public.native_publication_snapshot TO authenticated;
REVOKE ALL ON TABLE public.operation_day FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.operation_day TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.operation_day TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.operation_day TO service_role;
REVOKE ALL ON TABLE public.operation_plan_item FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.operation_plan_item TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.operation_plan_item TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.operation_plan_item TO service_role;
REVOKE ALL ON TABLE public.platform_spec FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.platform_spec TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.platform_spec TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.platform_spec TO service_role;
REVOKE ALL ON TABLE public.publication_snapshot FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.publication_snapshot TO service_role;
GRANT SELECT ON TABLE public.publication_snapshot TO authenticated;
REVOKE ALL ON TABLE public.publish_task FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.publish_task TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.publish_task TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.publish_task TO service_role;
REVOKE ALL ON TABLE public.social_account FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.social_account TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.social_account TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.social_account TO service_role;
REVOKE ALL ON TABLE public.tenant FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant TO service_role;
REVOKE ALL ON TABLE public.topic FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.topic TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.topic TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.topic TO service_role;
REVOKE ALL ON TABLE public.usage_record FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.usage_record TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.usage_record TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.usage_record TO service_role;
REVOKE ALL ON TABLE public.video_project FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.video_project TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.video_project TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.video_project TO service_role;

reset search_path;
reset check_function_bodies;

-- ---------- 发布语言：全局只读 ----------
ALTER TABLE public.app_language ENABLE ROW LEVEL SECURITY;
CREATE POLICY app_language_read ON public.app_language FOR SELECT TO authenticated USING (true);
