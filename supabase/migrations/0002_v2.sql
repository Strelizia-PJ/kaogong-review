-- ============================================================================
-- 复习应用 云端 schema v2（0002_v2）
--
-- 用途：v1 → v2 数据层扩展：
--       * subjects 增列：desired_retention（分科目目标保持率）/ suspended（科目级搁置）
--       * knowledge_points 增列：category_id（二级子类归属）/ suspended（知识点级搁置）
--       * 新表 categories（科目二级子类）、user_settings（每用户全局 FSRS 权重，一行/用户）
-- 执行位置：Supabase Dashboard → SQL Editor，整个文件粘贴后执行即可（可重复执行）。
-- 必须在 0001_init.sql 之后执行：依赖其创建的 subjects / knowledge_points 表与
-- set_updated_at 触发器函数；本文件幂等（add column if not exists / create table if not exists）。
--
-- 模型约定与 0001 相同：
--   * 主键 uuid 由客户端生成，云端不做默认值生成。
--   * 软删除模型：删除 = deleted = true 的行更新，云端行永不物理删除，
--     因此不建任何 DELETE 策略（user_settings 无 deleted 列，同样不开放 DELETE）。
--   * 跨表外键（subject_id / category_id）刻意不建：客户端 upsert 按行独立推送，
--     行到达顺序无法保证父行先到，外键会误拒；一致性由客户端保证。
-- ============================================================================

-- ---------- subjects：分科目目标保持率 + 科目级搁置 ----------
alter table public.subjects
  add column if not exists desired_retention real not null default 0.9;

alter table public.subjects
  add column if not exists suspended boolean not null default false;

-- ---------- knowledge_points：子类归属 + 知识点级搁置 ----------
alter table public.knowledge_points
  add column if not exists category_id uuid;

alter table public.knowledge_points
  add column if not exists suspended boolean not null default false;

-- ---------- categories（科目二级子类） ----------
create table if not exists public.categories (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id  uuid not null,
  name        text not null,
  sort_order  integer not null default 0,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists categories_user_id_updated_at_idx
  on public.categories (user_id, updated_at);

drop trigger if exists categories_set_updated_at on public.categories;
create trigger categories_set_updated_at
  before insert or update on public.categories
  for each row execute function public.set_updated_at();

alter table public.categories enable row level security;

drop policy if exists "categories_select_own" on public.categories;
create policy "categories_select_own" on public.categories
  for select using (auth.uid() = user_id);

drop policy if exists "categories_insert_own" on public.categories;
create policy "categories_insert_own" on public.categories
  for insert with check (auth.uid() = user_id);

drop policy if exists "categories_update_own" on public.categories;
create policy "categories_update_own" on public.categories
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- user_settings（每用户全局设置，一行/用户） ----------
-- user_id 唯一约束保证一行/用户；id 仍为主键，与客户端同步引擎 onConflict:'id' 统一。
create table if not exists public.user_settings (
  id                  uuid primary key,
  user_id             uuid not null unique default auth.uid() references auth.users (id) on delete cascade,
  fsrs_weights        real[],
  weights_updated_at  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists user_settings_user_id_updated_at_idx
  on public.user_settings (user_id, updated_at);

drop trigger if exists user_settings_set_updated_at on public.user_settings;
create trigger user_settings_set_updated_at
  before insert or update on public.user_settings
  for each row execute function public.set_updated_at();

alter table public.user_settings enable row level security;

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own" on public.user_settings
  for select using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own" on public.user_settings
  for insert with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own" on public.user_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
