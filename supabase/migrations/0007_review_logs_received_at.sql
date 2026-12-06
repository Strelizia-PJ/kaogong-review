-- 复习应用 schema v7：复习时间用于学习统计，服务器接收时间用于增量同步。
-- 在 Supabase SQL Editor 中执行，需先执行 0001–0006。可重复执行。
-- 存量行一次性回填，客户端更换游标后重新核对历史日志。
begin;

alter table public.review_logs add column if not exists received_at timestamptz;
update public.review_logs set received_at = clock_timestamp() where received_at is null;
alter table public.review_logs alter column received_at set default clock_timestamp();
alter table public.review_logs alter column received_at set not null;

create or replace function public.stamp_review_log_received_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if TG_OP = 'INSERT' then
    -- 忽略客户端提供的时间，设备时钟和旧备份不能影响同步游标。
    NEW.received_at := clock_timestamp();
    return NEW;
  end if;
  -- 日志只追加；保留 UPDATE RLS 供 upsert 幂等重试，但旧内容不可改写。
  return OLD;
end;
$$;

drop trigger if exists review_logs_stamp_received_at on public.review_logs;
create trigger review_logs_stamp_received_at
  before insert or update on public.review_logs
  for each row execute function public.stamp_review_log_received_at();

create index if not exists review_logs_user_received_id_idx
  on public.review_logs (user_id, received_at, id);

commit;
