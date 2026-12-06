-- ============================================================================
-- 复习应用 云端 schema v6（0006_review_logs_update_policy）
--
-- 用途：review_logs 补 UPDATE 策略，放行幂等重推。客户端推送统一 upsert
--       onConflict:'id'（src/sync/backend.ts），upsert 撞到云端已有行时走
--       INSERT ... ON CONFLICT DO UPDATE，Postgres 按更新路径校验 RLS；
--       本表此前仅 SELECT/INSERT 策略，任何已推送日志的重推（备份导入本地
--       缺行入队、推送响应丢失后的重试、推送成功与 outbox 清理之间崩溃）
--       均报 42501 "new row violates row-level security policy (USING
--       expression)"，且 outbox 条目无法清理，整条同步被卡死。
-- 语义不变：应用侧仍只追加日志（无 updated_at 列、不挂触发器），UPDATE
--       仅为 upsert 幂等兜底——重推内容与云端同 id 行一致，实为无操作。
-- 执行位置：Supabase Dashboard → SQL Editor，整个文件粘贴后执行即可（可重复执行）。
-- 必须在 0001_init.sql 之后执行；本文件幂等（drop policy if exists）。
-- ============================================================================

drop policy if exists "review_logs_update_own" on public.review_logs;
create policy "review_logs_update_own" on public.review_logs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
