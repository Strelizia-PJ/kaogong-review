-- ============================================================================
-- 复习应用 云端 schema v5（0005_user_settings_id）
--
-- 用途：user_settings 行主键统一为 user_id（一行/用户不变量）。
--       老版本各设备首建行 id 是各自随机 uuid，多端同账号会写出两行
--       （id 不同、user_id 相同），客户端 upsert onConflict:'id' 走 INSERT，
--       撞 user_id 唯一约束抛错并卡死整条同步。id 恒等于 user_id 后，
--       多端同账号恒定同主键，upsert 自然命中同一行。
-- 执行位置：Supabase Dashboard → SQL Editor，整个文件粘贴后执行即可（可重复执行）。
-- 必须在 0002_v2.sql 之后执行：依赖其创建的 user_settings 表；本文件幂等
-- （update ... where id <> user_id，已满足条件的行不会被再次改写）。
-- ============================================================================

update public.user_settings set id = user_id where id <> user_id;
