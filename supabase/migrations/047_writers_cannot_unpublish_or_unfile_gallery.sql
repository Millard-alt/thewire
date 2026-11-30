-- =============================================================================
--  047_writers_cannot_unpublish_or_unfile_gallery.sql
--  A WRITER FILES. THEY DO NOT TAKE LIVE WORK DOWN, AND THEY DO NOT DECIDE
--  WHAT THE PUBLIC GALLERY SHOWS.
-- =============================================================================
--
-- WHAT THIS FILE CHANGES
--
-- Migration 033 gave a Writer a one-way door: they could not move a row INTO
-- 'Published', but they could freely move one OUT of it. That was described as
-- "pulling something off the air is never the escalation this guards against".
-- The newsroom has decided otherwise. Taking a live story down is an editorial
-- decision, and a Writer is not an editor.
--
-- So the two publish guards now refuse BOTH directions for a non-approver:
--
--      Writer -> Published     refused (as before, migration 033)
--      Writer -> anything else FROM Published   refused (new)
--
-- A Writer may still move a Rejected draft back to Pending Review -- that is
-- re-submitting work for review, not deciding what the paper publishes.
--
-- THE GALLERY
--
-- `media_assets` is the shared image shelf behind the public Photo Gallery.
-- `in_gallery`, `gallery_order`, `category_id` and `status` are the Owner's
-- publication decisions. Migration 037 already narrows the RLS policy so a
-- Writer cannot update an approved row, but that is a POLICY: it filters rows
-- rather than raising, and it is absent on a database where 037 has not been
-- run. The trigger below enforces the same rule in every world:
--
--      a Writer may correct the caption or URL of their own PENDING upload
--      a Writer may not approve it, put it in the gallery, remove it from the
--      gallery, re-file it, or delete it
--
-- `can_approve()` is restated here, identically to 030/033, so this file can be
-- applied on its own without the 42883 that 033 once hit. It is idempotent.
--
-- Run after 033 (and ideally after 037). Safe to re-run.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. The approver tier, restated so this file stands alone.
-- -----------------------------------------------------------------------------
create or replace function public.can_approve()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.is_owner()
      or exists (
    select 1
      from public.staff_accounts a
     where a.id = public.current_account_id()
       and a.status = 'active'
       and a.role = 'Board Manager'
  );
$$;

comment on function public.can_approve() is
  'May this session move a row between review states? The Owner seat, or an '
  'ACTIVE Board Manager. Restated from 030/033 so 047 can run standalone.';

revoke all on function public.can_approve() from public;
grant execute on function public.can_approve() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. ARTICLES: a live story stays live until an approver takes it down.
-- -----------------------------------------------------------------------------
create or replace function public.articles_publish_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.can_approve() then
    return new;
  end if;

  if new.status is distinct from old.status then
    -- DOWNWARD: taking a live story off the site. This is the direction 033
    -- deliberately allowed and the newsroom has now closed.
    if lower(coalesce(old.status, '')) = 'published' then
      raise exception 'only the Owner or a Board Manager can unpublish an article'
        using errcode = '42501';
    end if;

    -- UPWARD: the original 033 rule. Kept so a Writer cannot self-publish.
    if lower(coalesce(new.status, '')) = 'published' then
      raise exception 'only the Owner or a Board Manager can publish an article'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.articles_publish_guard() is
  'Refuses a Writer publishing AND unpublishing an article. 033 closed the '
  'upward move; 047 closes the downward move, so a live story cannot be taken '
  'off the site by its author.';

drop trigger if exists articles_publish_guard_trg on public.articles;
create trigger articles_publish_guard_trg
  before update on public.articles
  for each row execute function public.articles_publish_guard();

-- -----------------------------------------------------------------------------
-- 2. INTERVIEWS: the same two-way rule.
-- -----------------------------------------------------------------------------
create or replace function public.interviews_publish_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.can_approve() then
    return new;
  end if;

  if new.status is distinct from old.status then
    if lower(coalesce(old.status, '')) = 'published' then
      raise exception 'only the Owner or a Board Manager can unpublish an interview'
        using errcode = '42501';
    end if;

    if lower(coalesce(new.status, '')) = 'published' then
      raise exception 'only the Owner or a Board Manager can publish an interview'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.interviews_publish_guard() is
  'Refuses a Writer publishing AND unpublishing an interview. 033 closed the '
  'upward move; 047 closes the downward move.';

drop trigger if exists interviews_publish_guard_trg on public.interviews;
create trigger interviews_publish_guard_trg
  before update on public.interviews
  for each row execute function public.interviews_publish_guard();

-- -----------------------------------------------------------------------------
-- 3. MEDIA: a Writer may fix their pending upload, and nothing else.
-- -----------------------------------------------------------------------------
-- The comparison is DIFFERENTIAL -- every column except the two a Writer is
-- allowed to correct is compared at once, so a column added later (another
-- gallery flag, a crop, a credit) cannot quietly become Writer-editable.
--
-- `to_jsonb(old) ->> 'status'` rather than `old.status`: on a database where
-- migration 037 has not been run there is no status column, and a direct
-- reference would fail at runtime with 42703 instead of failing safe.
create or replace function public.media_gallery_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.can_approve() then
    return new;
  end if;

  -- An approved photograph is not a Writer's to edit or unfile. Migration 037
  -- already filters this at the policy layer; this is the enforcement that
  -- survives a missing or re-created policy.
  if lower(coalesce(to_jsonb(old) ->> 'status', '')) = 'approved' then
    raise exception 'an approved photograph can only be edited or removed by the Owner or a Board Manager'
      using errcode = '42501';
  end if;

  -- Caption and URL are corrections to the Writer's own pending upload.
  -- Everything else is a publication decision.
  if (to_jsonb(new) - 'caption' - 'url' - 'created_at')
     is distinct from (to_jsonb(old) - 'caption' - 'url' - 'created_at') then
    raise exception 'only the Owner or a Board Manager can publish, remove or re-file a gallery photograph'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

comment on function public.media_gallery_guard() is
  'A Writer may change only the caption or URL of their own pending photo. '
  'in_gallery, gallery_order, category_id and status are approver decisions. '
  'Differential, so a column added later is protected automatically.';

drop trigger if exists media_gallery_guard_trg on public.media_assets;
create trigger media_gallery_guard_trg
  before update on public.media_assets
  for each row execute function public.media_gallery_guard();

-- -----------------------------------------------------------------------------
-- 4. MEDIA INSERTS: no self-publishing on the way in.
-- -----------------------------------------------------------------------------
-- Migration 037 pins `status = 'pending'` in the insert policy. This does the
-- same for the gallery flags, so an upload cannot arrive pre-published even if
-- the policy layer is older or has been re-created loosely.
create or replace function public.media_gallery_insert_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.can_approve() then
    return new;
  end if;

  if coalesce((to_jsonb(new) ->> 'in_gallery')::boolean, false) then
    raise exception 'only the Owner or a Board Manager can publish a photograph to the gallery'
      using errcode = '42501';
  end if;

  if lower(coalesce(to_jsonb(new) ->> 'status', 'pending')) <> 'pending' then
    raise exception 'a photograph must wait for approval before it can be published'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

comment on function public.media_gallery_insert_guard() is
  'A Writer uploads to the shelf, never straight into the gallery: in_gallery '
  'must be false and status must be pending. 037''s insert policy does the same; '
  'this is the enforcement that survives a missing policy.';

drop trigger if exists media_gallery_insert_guard_trg on public.media_assets;
create trigger media_gallery_insert_guard_trg
  before insert on public.media_assets
  for each row execute function public.media_gallery_insert_guard();

-- -----------------------------------------------------------------------------
-- 5. MEDIA DELETE: purging a photograph stays the Owner's decision.
-- -----------------------------------------------------------------------------
-- 035 and 037 both make this Owner-only in policy. A trigger makes it true even
-- on a database where those policies were never applied, and gives the Writer a
-- clear refusal instead of a silent "nothing happened".
create or replace function public.media_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'only the Owner can delete a photograph'
      using errcode = '42501';
  end if;

  return old;
end;
$$;

comment on function public.media_delete_guard() is
  'Only the Owner seat may delete a media_assets row. 035/037 say the same in '
  'policy; this is the enforcement that survives a missing policy.';

drop trigger if exists media_delete_guard_trg on public.media_assets;
create trigger media_delete_guard_trg
  before delete on public.media_assets
  for each row execute function public.media_delete_guard();

commit;

-- -----------------------------------------------------------------------------
-- 6. VERIFY (read-only, changes nothing)
-- -----------------------------------------------------------------------------
select
  (select count(*) from pg_trigger
    where tgname in ('articles_publish_guard_trg',
                     'interviews_publish_guard_trg',
                     'media_gallery_guard_trg',
                     'media_gallery_insert_guard_trg',
                     'media_delete_guard_trg'))            as writer_guards,
  -- Must be 1: the trigger now tests the DOWNWARD move too.
  (select count(*) from pg_proc
    where proname = 'articles_publish_guard'
      and prosrc like '%can unpublish an article%')        as article_unpublish_guard,
  (select count(*) from pg_proc
    where proname = 'interviews_publish_guard'
      and prosrc like '%can unpublish an interview%')      as interview_unpublish_guard,
  (select count(*) from pg_proc
    where proname = 'media_gallery_guard')                 as gallery_guard;

-- Expected: writer_guards 5, article_unpublish_guard 1,
-- interview_unpublish_guard 1, gallery_guard 1.
