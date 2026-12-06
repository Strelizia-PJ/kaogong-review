-- ============================================================================
-- 复习应用 云端 schema v3（0003_exam）
--
-- 用途：user_settings 增列 exam_date（考试日期，date，本地日历日，null = 未设置），
--       今日页据此显示倒计时。
-- 执行位置：Supabase Dashboard → SQL Editor，整个文件粘贴后执行即可（可重复执行）。
-- 必须在 0002_v2.sql 之后执行：依赖其创建的 user_settings 表；本文件幂等
-- （add column if not exists）。新列为可空且无默认值，不影响既有行与同步写入。
-- ============================================================================

alter table public.user_settings
  add column if not exists exam_date date;
