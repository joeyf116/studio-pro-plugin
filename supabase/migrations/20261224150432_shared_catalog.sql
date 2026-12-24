-- Existing private snapshots stay owner-only. A new submission becomes visible
-- only when its metadata is inserted after all transfers have succeeded.
alter table public.practice_songs
 add column listed boolean not null default false,
 add column drills jsonb not null default '[]'
 check (jsonb_typeof(drills)='array' and length(drills::text)<=65536);
alter policy "Read own or shared songs" on public.practice_songs
 using (listed or owner_id=(select auth.uid()));
alter policy "Publish own" on public.practice_songs
 with check (listed and owner_id=(select auth.uid()));
alter policy "Read private practice files" on storage.objects
 using (bucket_id='practice-files' and (
   (storage.foldername(name))[1]=(select auth.uid())::text or exists (
    select 1 from public.practice_songs s where s.listed
      and s.owner_id::text=(storage.foldername(name))[1]
      and s.id::text=(storage.foldername(name))[2]
      and array_length(storage.foldername(name),1)=2
      and (storage.filename(name)='score' or
        (s.audio_size>0 and storage.filename(name) ~ '^audio-[0-9]+$'))
   )));
revoke all on public.practice_shares from authenticated;
create index practice_catalog_recent on public.practice_songs(created_at desc,id) where listed;
